#!/usr/bin/env node
import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  createReplyPicker,
  listScenarioNames,
  loadScenario,
} from './scenario.mjs'

const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 64 * 1024 * 1024
const USAGE_EXIT_CODE = 2
const TEXT_CHUNK_COUNT = 4
const DEFAULT_USAGE = {
  prompt_tokens: 10,
  completion_tokens: 5,
  cached_tokens: 0,
}
const NO_TOKENS = { input: 0, output: 0, cache_read: 0, total: 0 }
const UNMATCHED_REPLY = { text: 'ok' }
const BROKEN_JSON = '{"id":"chatcmpl-kit","choices":[{"index":0,"delta":{'

function readOptions() {
  const { values } = parseArgs({
    options: {
      scenario: { type: 'string' },
      port: { type: 'string', default: '0' },
      list: { type: 'boolean', default: false },
    },
  })
  return values
}

function countTokens(usage) {
  const input = usage.prompt_tokens - usage.cached_tokens
  return {
    input,
    output: usage.completion_tokens,
    cache_read: usage.cached_tokens,
    total: usage.prompt_tokens + usage.completion_tokens,
  }
}

function addTokens(left, right) {
  return Object.fromEntries(
    Object.keys(NO_TOKENS).map(kind => [kind, left[kind] + right[kind]]),
  )
}

function sumTokens(entries) {
  return entries.map(entry => entry.tokens).reduce(addTokens, NO_TOKENS)
}

function buildReport(scenario, log) {
  return {
    scenario: scenario.name,
    requests: log.length,
    tokens: sumTokens(log),
    tokens_reported_to_client: sumTokens(log.filter(entry => entry.usage_sent)),
    log,
  }
}

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json', ...headers })
  response.end(JSON.stringify(payload))
}

function sendError(response, status, message, headers = {}) {
  const error = { message, type: 'kit_error', code: status }
  sendJson(response, status, { error }, headers)
}

async function readRequestBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!Array.isArray(body?.messages)) {
    throw new Error('messages must be a list')
  }
  return body
}

function buildToolCalls(reply, requestNumber) {
  return (reply.tool_calls ?? []).map((call, index) => ({
    index,
    id: `call_kit_${requestNumber}_${index}`,
    type: 'function',
    function: {
      name: call.name,
      arguments: JSON.stringify(call.arguments ?? {}),
    },
  }))
}

function buildUsagePayload(usage) {
  return {
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    total_tokens: usage.prompt_tokens + usage.completion_tokens,
    prompt_tokens_details: { cached_tokens: usage.cached_tokens },
  }
}

function buildAnswer(scenario, reply, requestNumber) {
  const toolCalls = buildToolCalls(reply, requestNumber)
  return {
    id: `chatcmpl-kit-${requestNumber}`,
    created: Math.floor(Date.now() / 1000),
    model: reply.answer_model ?? scenario.model,
    text: reply.text ?? '',
    toolCalls,
    finishReason:
      reply.finish_reason ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
    usage:
      reply.usage === null
        ? null
        : buildUsagePayload({ ...DEFAULT_USAGE, ...reply.usage }),
  }
}

function buildCompletion(answer) {
  const message = { role: 'assistant', content: answer.text }
  if (answer.toolCalls.length > 0) {
    message.tool_calls = answer.toolCalls.map(({ index, ...call }) => call)
  }
  return {
    id: answer.id,
    object: 'chat.completion',
    created: answer.created,
    model: answer.model,
    choices: [{ index: 0, message, finish_reason: answer.finishReason }],
    ...(answer.usage && { usage: answer.usage }),
  }
}

function splitText(text) {
  const size = Math.max(1, Math.ceil(text.length / TEXT_CHUNK_COUNT))
  const parts = []
  for (let offset = 0; offset < text.length; offset += size) {
    parts.push(text.slice(offset, offset + size))
  }
  return parts
}

function buildStreamChunks(answer) {
  const envelope = {
    id: answer.id,
    object: 'chat.completion.chunk',
    created: answer.created,
    model: answer.model,
  }
  const withDelta = (delta, finishReason = null) => ({
    ...envelope,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })
  return [
    withDelta({ role: 'assistant', content: '' }),
    ...splitText(answer.text).map(content => withDelta({ content })),
    ...answer.toolCalls.map(call => withDelta({ tool_calls: [call] })),
    withDelta({}, answer.finishReason),
    ...(answer.usage
      ? [{ ...envelope, choices: [], usage: answer.usage }]
      : []),
  ]
}

function writePart(response, part) {
  return new Promise(resolve => response.write(part, resolve))
}

async function cutConnection(response, part) {
  await writePart(response, part)
  response.destroy()
}

async function sendStream(response, reply, answer) {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  if (reply.broken_json) {
    response.end(`data: ${BROKEN_JSON}\n\ndata: [DONE]\n\n`)
    return
  }
  const lines = buildStreamChunks(answer).map(
    chunk => `data: ${JSON.stringify(chunk)}\n\n`,
  )
  const cutIndex = Math.floor(lines.length / 2)
  for (const [index, line] of lines.entries()) {
    if (response.destroyed) return
    if (reply.chunk_delay_ms) await sleep(reply.chunk_delay_ms)
    if (reply.cut_off && index === cutIndex) {
      await cutConnection(response, line.slice(0, line.length / 2))
      return
    }
    await writePart(response, line)
  }
  response.end('data: [DONE]\n\n')
}

async function sendWhole(response, reply, answer) {
  if (reply.broken_json) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(BROKEN_JSON)
    return
  }
  const body = JSON.stringify(buildCompletion(answer))
  if (!reply.cut_off) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(body)
    return
  }
  response.writeHead(200, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  })
  await cutConnection(response, body.slice(0, body.length / 2))
}

function describeOutcome(reply) {
  if (reply.status) return `http_${reply.status}`
  if (reply.broken_json) return 'broken_json'
  if (reply.cut_off) return 'cut_off'
  return 'answered'
}

function createChatHandler(scenario, log) {
  const pickReply = createReplyPicker(scenario)
  return async function handleChat(request, response) {
    let body
    try {
      body = await readRequestBody(request)
    } catch (error) {
      sendError(response, 400, error.message)
      return
    }
    const matchedReply = pickReply(body)
    const reply = matchedReply ?? UNMATCHED_REPLY
    const requestNumber = log.length + 1
    const answer = buildAnswer(scenario, reply, requestNumber)
    const outcome = describeOutcome(reply)
    log.push({
      number: requestNumber,
      matched: matchedReply !== null,
      outcome,
      stream: body.stream === true,
      model_asked: body.model ?? null,
      model_answered: outcome === 'answered' ? answer.model : null,
      usage_sent: outcome === 'answered' && answer.usage !== null,
      tokens: reply.status
        ? NO_TOKENS
        : countTokens({ ...DEFAULT_USAGE, ...reply.usage }),
    })
    if (reply.first_byte_delay_ms) await sleep(reply.first_byte_delay_ms)
    if (response.destroyed) return
    if (reply.status) {
      const headers =
        reply.retry_after_seconds === undefined
          ? {}
          : { 'retry-after': String(reply.retry_after_seconds) }
      sendError(response, reply.status, reply.text ?? 'kit error', headers)
      return
    }
    const send = body.stream === true ? sendStream : sendWhole
    await send(response, reply, answer)
  }
}

function createRequestListener(scenario) {
  const log = []
  const handleChat = createChatHandler(scenario, log)
  return async function handleRequest(request, response) {
    const { pathname } = new URL(request.url, `http://${HOST}`)
    if (request.method === 'GET' && pathname === '/kit/report') {
      sendJson(response, 200, buildReport(scenario, log))
      return
    }
    if (request.method === 'GET' && pathname === '/v1/models') {
      const model = { id: scenario.model, object: 'model', owned_by: 'kit' }
      sendJson(response, 200, { object: 'list', data: [model] })
      return
    }
    if (request.method === 'POST' && pathname === '/v1/chat/completions') {
      await handleChat(request, response)
      return
    }
    sendError(response, 404, 'not found')
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => resolve(server.address().port))
  })
}

async function findClosedPort() {
  const placeholder = createServer()
  const port = await listen(placeholder, 0)
  await new Promise(resolve => placeholder.close(resolve))
  return port
}

async function main() {
  const options = readOptions()
  if (options.list) {
    process.stdout.write(`${listScenarioNames().join('\n')}\n`)
    return
  }
  if (!options.scenario)
    throw new Error('--scenario <name or path> is required')
  const scenario = loadScenario(options.scenario)
  const handleRequest = createRequestListener(scenario)
  const server = createServer((request, response) => {
    handleRequest(request, response).catch(error => {
      process.stderr.write(`fake-model-server: ${error.message}\n`)
      response.destroy()
    })
  })
  const port = await listen(server, Number(options.port))
  const modelPort = scenario.refuse_connections ? await findClosedPort() : port
  const address = {
    base_url: `http://${HOST}:${modelPort}/v1`,
    report_url: `http://${HOST}:${port}/kit/report`,
    scenario: scenario.name,
    model: scenario.model,
    pid: process.pid,
  }
  process.stdout.write(`${JSON.stringify(address)}\n`)
}

main().catch(error => {
  process.stderr.write(`fake-model-server: ${error.message}\n`)
  process.exit(USAGE_EXIT_CODE)
})
