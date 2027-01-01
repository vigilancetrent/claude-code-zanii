import type {
  ModelProfile,
  ProbeAnswer,
  ProbeName,
} from '../../../utils/model/modelProfile.js'
import { PROBE_NAMES } from '../../../utils/model/modelProfile.js'

export const PROBE_TIME_LIMIT_MS = 30_000

const PROBE_TOOL_NAME = 'record_word'
const MILLISECONDS_PER_SECOND = 1000
const REFUSAL_STATUSES = new Set([400, 422])

const PROBE_TOOL = {
  type: 'function',
  function: {
    name: PROBE_TOOL_NAME,
    description: 'Record one word.',
    parameters: {
      type: 'object',
      properties: { word: { type: 'string' } },
      required: ['word'],
    },
  },
}

const WORD_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'word_answer',
    strict: true,
    schema: {
      type: 'object',
      properties: { word: { type: 'string' } },
      required: ['word'],
      additionalProperties: false,
    },
  },
}

export type ProbeResponse = { status: number; body: unknown }
export type SendProbe = (
  body: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ProbeResponse>

export type ProbeFinding = { answer: ProbeAnswer; detail?: string }
export type ProbeResults = {
  findings: Record<ProbeName, ProbeFinding>
  firstRequestSeconds: number | null
  probedAt: string
}

type Attempt = { response?: ProbeResponse; failure?: string; seconds: number }
type ChatMessage = Record<string, unknown>

export type ProbeRun = {
  model: string
  send: SendProbe
  timeLimitMs?: number
  now?: () => number
}

async function attempt(
  run: ProbeRun,
  extra: Record<string, unknown>,
  prompt: string,
): Promise<Attempt> {
  const now = run.now ?? Date.now
  const limit = run.timeLimitMs ?? PROBE_TIME_LIMIT_MS
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<'expired'>(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve('expired')
    }, limit)
  })
  const startedAt = now()
  const secondsTaken = (): number =>
    (now() - startedAt) / MILLISECONDS_PER_SECOND
  try {
    const result = await Promise.race([
      run.send(
        {
          model: run.model,
          messages: [{ role: 'user', content: prompt }],
          stream: false,
          ...extra,
        },
        controller.signal,
      ),
      expired,
    ])
    if (result === 'expired')
      return {
        failure: `no answer within ${limit / MILLISECONDS_PER_SECOND} seconds`,
        seconds: secondsTaken(),
      }
    return { response: result, seconds: secondsTaken() }
  } catch (error) {
    return {
      failure: `request failed (${error instanceof Error ? error.name : 'error'})`,
      seconds: secondsTaken(),
    }
  } finally {
    clearTimeout(timer)
  }
}

function succeeded(response: ProbeResponse | undefined): boolean {
  return (
    response !== undefined && response.status >= 200 && response.status < 300
  )
}

function firstMessage(body: unknown): ChatMessage | undefined {
  if (!body || typeof body !== 'object') return undefined
  const choices = (body as { choices?: unknown }).choices
  if (!Array.isArray(choices)) return undefined
  const message = (choices[0] as { message?: unknown } | undefined)?.message
  return message && typeof message === 'object'
    ? (message as ChatMessage)
    : undefined
}

function findingFrom(
  result: Attempt,
  passes: (message: ChatMessage) => boolean,
): ProbeFinding {
  const { response, failure } = result
  if (!response) return { answer: 'unknown', detail: failure }
  if (REFUSAL_STATUSES.has(response.status))
    return {
      answer: 'no',
      detail: `the server refused the request (HTTP ${response.status})`,
    }
  if (!succeeded(response))
    return { answer: 'unknown', detail: `HTTP ${response.status}` }
  const message = firstMessage(response.body)
  if (!message)
    return { answer: 'unknown', detail: 'the answer had no message' }
  return { answer: passes(message) ? 'yes' : 'no' }
}

function callsProbeTool(message: ChatMessage): boolean {
  const calls = message.tool_calls
  return (
    Array.isArray(calls) &&
    calls.some(
      call =>
        (call as { function?: { name?: unknown } } | null)?.function?.name ===
        PROBE_TOOL_NAME,
    )
  )
}

function hasWordJson(message: ChatMessage): boolean {
  if (typeof message.content !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(message.content)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { word?: unknown }).word === 'string'
    )
  } catch {
    return false
  }
}

function hasReasoning(message: ChatMessage): boolean {
  const separate = [message.reasoning_content, message.reasoning].some(
    text => typeof text === 'string' && text.trim() !== '',
  )
  const inline =
    typeof message.content === 'string' && message.content.includes('<think>')
  return separate || inline
}

function reasoningFinding(results: Attempt[]): ProbeFinding {
  const messages = results.flatMap(result => {
    const message = succeeded(result.response)
      ? firstMessage(result.response?.body)
      : undefined
    return message ? [message] : []
  })
  if (messages.length === 0)
    return { answer: 'unknown', detail: 'no request returned a message' }
  return messages.some(hasReasoning)
    ? { answer: 'yes' }
    : { answer: 'no', detail: 'none came back on these short requests' }
}

function allUnknown(detail: string): Record<ProbeName, ProbeFinding> {
  const findings = {} as Record<ProbeName, ProbeFinding>
  for (const name of PROBE_NAMES) findings[name] = { answer: 'unknown', detail }
  return findings
}

export async function runModelProbes(run: ProbeRun): Promise<ProbeResults> {
  const probedAt = new Date((run.now ?? Date.now)()).toISOString()
  const plain = await attempt(run, {}, 'Reply with the single word ready.')
  if (!succeeded(plain.response))
    return {
      findings: allUnknown(
        `the plain request failed: ${plain.failure ?? `HTTP ${plain.response?.status}`}`,
      ),
      firstRequestSeconds: null,
      probedAt,
    }

  const toolCall = await attempt(
    run,
    { tools: [PROBE_TOOL] },
    `Call the tool ${PROBE_TOOL_NAME} with the word ready.`,
  )
  const forcedChoice = await attempt(
    run,
    {
      tools: [PROBE_TOOL],
      tool_choice: { type: 'function', function: { name: PROBE_TOOL_NAME } },
    },
    'Say hello.',
  )
  const jsonSchema = await attempt(
    run,
    { response_format: WORD_SCHEMA },
    'Give the word ready as JSON.',
  )
  const effort = await attempt(
    run,
    { reasoning_effort: 'low' },
    'Reply with the single word ready.',
  )

  return {
    findings: {
      nativeToolCall: findingFrom(toolCall, callsProbeTool),
      forcedToolChoice: findingFrom(forcedChoice, callsProbeTool),
      jsonSchemaOutput: findingFrom(jsonSchema, hasWordJson),
      reasoningEffort: findingFrom(effort, () => true),
      reasoningContent: reasoningFinding([plain, effort]),
    },
    firstRequestSeconds: plain.seconds,
    probedAt,
  }
}

export function toObserved(results: ProbeResults): ModelProfile['observed'] {
  const { probedAt } = results
  const observed: ModelProfile['observed'] = {
    firstRequestSeconds: { seconds: results.firstRequestSeconds, probedAt },
  }
  for (const name of PROBE_NAMES)
    observed[name] = { answer: results.findings[name].answer, probedAt }
  return observed
}
