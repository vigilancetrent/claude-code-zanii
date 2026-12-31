import type { RequestErrorKind } from './eventSchema.js'

type Json = Record<string, unknown>
type WireFormat = 'anthropic' | 'chat' | 'responses' | 'gemini'

export type ModelRequest = {
  format: WireFormat
  model: string
  outputCap: number | null
  isSigned: boolean
  body: Json
}

export type AnswerFacts = {
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  longCacheWriteTokens: number
  webSearches: number
  answerChars: number
  isFastSpeed: boolean
  isFinished: boolean
  isLastPart: boolean
  isRefused: boolean
  errorKind: RequestErrorKind | null
}

const CHARS_PER_TOKEN = 4
const BINARY_BLOCK_TOKENS = 2_000
const BINARY_TEXT = /^(?:data:[\w/+.-]+;base64,)?[A-Za-z0-9+/=]{4096,}$/
const MIN_THINKING_BUDGET = 1_024

const REFUSED_STOP_REASONS = new Set([
  'refusal',
  'content_filter',
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
])

const CONTEXT_OVERFLOW_TEXT =
  /prompt is too long|context_length_exceeded|maximum context length|exceeds the (?:available |maximum )?context|exceeds[^.]*context size|too many tokens[^.]*context/i
const MODEL_NOT_FOUND_TEXT =
  /model_not_found|invalid model name|model[^.]{0,120}(?:not found|does not exist|not exist)/i
const OVERLOADED_TEXT = /overloaded/i

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordAt(source: Json, field: string): Json {
  const value = source[field]
  return isRecord(value) ? value : {}
}

function firstRecordAt(source: Json, field: string): Json {
  const list = source[field]
  return Array.isArray(list) && isRecord(list[0]) ? list[0] : {}
}

function countAt(source: Json, field: string): number | null {
  const value = source[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.max(0, Math.round(value))
}

function textAt(source: Json, field: string): string | null {
  const value = source[field]
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function parseJsonRecord(text: string): Json | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function matchEndpoint(
  pathname: string,
): { format: WireFormat; model: string | null; isSigned: boolean } | null {
  if (pathname.endsWith('/chat/completions')) {
    return { format: 'chat', model: null, isSigned: false }
  }
  if (pathname.endsWith('/responses')) {
    return { format: 'responses', model: null, isSigned: false }
  }
  if (pathname.endsWith('/messages')) {
    return { format: 'anthropic', model: null, isSigned: false }
  }
  const gemini = pathname.match(
    /\/models\/([^/]+):(?:stream)?[gG]enerateContent$/,
  )
  if (gemini) return { format: 'gemini', model: gemini[1]!, isSigned: false }
  const vertex = pathname.match(/\/models\/([^/]+):(?:streamRawP|rawP)redict$/)
  if (vertex && vertex[1] !== 'count-tokens') {
    return { format: 'anthropic', model: vertex[1]!, isSigned: false }
  }
  const bedrock = pathname.match(
    /\/model\/([^/]+)\/invoke(?:-with-response-stream)?$/,
  )
  if (bedrock) {
    return { format: 'anthropic', model: bedrock[1]!, isSigned: true }
  }
  return null
}

const CONTENT_FIELD: Record<WireFormat, string> = {
  anthropic: 'messages',
  chat: 'messages',
  responses: 'input',
  gemini: 'contents',
}

function readOutputCap(format: WireFormat, body: Json): number | null {
  switch (format) {
    case 'anthropic':
      return countAt(body, 'max_tokens')
    case 'chat':
      return (
        countAt(body, 'max_completion_tokens') ?? countAt(body, 'max_tokens')
      )
    case 'responses':
      return countAt(body, 'max_output_tokens')
    case 'gemini':
      return countAt(recordAt(body, 'generationConfig'), 'maxOutputTokens')
  }
}

export function readModelRequest(
  url: string,
  body: unknown,
): ModelRequest | null {
  if (typeof body !== 'string' || !URL.canParse(url)) return null
  const endpoint = matchEndpoint(new URL(url).pathname)
  if (!endpoint) return null
  const parsed = parseJsonRecord(body)
  if (!parsed || !Array.isArray(parsed[CONTENT_FIELD[endpoint.format]])) {
    return null
  }
  const model = endpoint.model
    ? decodeURIComponent(endpoint.model)
    : textAt(parsed, 'model')
  if (!model) return null
  return {
    format: endpoint.format,
    model,
    outputCap: readOutputCap(endpoint.format, parsed),
    isSigned: endpoint.isSigned,
    body: parsed,
  }
}

function lowerThinkingBudget(body: Json, cap: number): Json {
  const thinking = recordAt(body, 'thinking')
  const budget = countAt(thinking, 'budget_tokens')
  if (budget === null || budget < cap) return body
  const lowered = Math.floor(cap / 2)
  if (lowered >= MIN_THINKING_BUDGET) {
    return { ...body, thinking: { ...thinking, budget_tokens: lowered } }
  }
  const { thinking: _removed, ...withoutThinking } = body
  return withoutThinking
}

export function lowerOutputCap(request: ModelRequest, cap: number): string {
  const { body, format } = request
  switch (format) {
    case 'anthropic':
      return JSON.stringify({
        ...lowerThinkingBudget(body, cap),
        max_tokens: cap,
      })
    case 'chat': {
      const field =
        'max_completion_tokens' in body ? 'max_completion_tokens' : 'max_tokens'
      return JSON.stringify({ ...body, [field]: cap })
    }
    case 'responses':
      return JSON.stringify({ ...body, max_output_tokens: cap })
    case 'gemini':
      return JSON.stringify({
        ...body,
        generationConfig: {
          ...recordAt(body, 'generationConfig'),
          maxOutputTokens: cap,
        },
      })
  }
}

export function estimateTokens(value: unknown): number {
  if (typeof value === 'string') {
    return BINARY_TEXT.test(value)
      ? BINARY_BLOCK_TOKENS
      : value.length / CHARS_PER_TOKEN
  }
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + estimateTokens(item), 0)
  }
  if (!isRecord(value)) return value === undefined ? 0 : 1
  return Object.entries(value).reduce(
    (sum, [key, item]) =>
      sum + key.length / CHARS_PER_TOKEN + 1 + estimateTokens(item),
    0,
  )
}

export function emptyAnswerFacts(): AnswerFacts {
  return {
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    longCacheWriteTokens: 0,
    webSearches: 0,
    answerChars: 0,
    isFastSpeed: false,
    isFinished: false,
    isLastPart: false,
    isRefused: false,
    errorKind: null,
  }
}

function latestCount(
  known: number | null,
  source: Json,
  field: string,
): number | null {
  const next = countAt(source, field)
  return next === null || (next === 0 && known !== null) ? known : next
}

function markStop(facts: AnswerFacts, reason: string | null): void {
  if (reason === null) return
  facts.isFinished = true
  if (REFUSED_STOP_REASONS.has(reason)) facts.isRefused = true
}

function readAnthropicUsage(
  facts: AnswerFacts,
  usage: Json,
  hasFinalOutput: boolean,
): void {
  facts.inputTokens = latestCount(facts.inputTokens, usage, 'input_tokens')
  facts.cacheReadTokens = latestCount(
    facts.cacheReadTokens,
    usage,
    'cache_read_input_tokens',
  )
  facts.cacheWriteTokens = latestCount(
    facts.cacheWriteTokens,
    usage,
    'cache_creation_input_tokens',
  )
  facts.longCacheWriteTokens =
    countAt(recordAt(usage, 'cache_creation'), 'ephemeral_1h_input_tokens') ??
    facts.longCacheWriteTokens
  facts.webSearches =
    countAt(recordAt(usage, 'server_tool_use'), 'web_search_requests') ??
    facts.webSearches
  if (usage.speed === 'fast') facts.isFastSpeed = true
  if (hasFinalOutput) {
    facts.outputTokens = latestCount(facts.outputTokens, usage, 'output_tokens')
  }
}

function readAnthropicPart(part: Json, facts: AnswerFacts): void {
  if (part.type === 'message_start') {
    const message = recordAt(part, 'message')
    facts.model = textAt(message, 'model')
    readAnthropicUsage(facts, recordAt(message, 'usage'), false)
    return
  }
  if (part.type === 'message_delta') {
    readAnthropicUsage(facts, recordAt(part, 'usage'), true)
    markStop(facts, textAt(recordAt(part, 'delta'), 'stop_reason'))
    return
  }
  if (part.type === 'message_stop') {
    facts.isFinished = true
    facts.isLastPart = true
    return
  }
  if (part.type !== 'message') return
  facts.model = textAt(part, 'model')
  facts.isFinished = true
  readAnthropicUsage(facts, recordAt(part, 'usage'), true)
  markStop(facts, textAt(part, 'stop_reason'))
}

function withoutCached(
  total: number | null,
  read: number | null,
  written: number | null,
): number | null {
  if (total === null) return null
  return Math.max(0, total - (read ?? 0) - (written ?? 0))
}

function readChatPart(part: Json, facts: AnswerFacts): void {
  facts.model = textAt(part, 'model') ?? facts.model
  const usage = recordAt(part, 'usage')
  const details = recordAt(usage, 'prompt_tokens_details')
  if (countAt(usage, 'prompt_tokens') !== null) {
    facts.cacheReadTokens =
      countAt(details, 'cached_tokens') ??
      countAt(usage, 'prompt_cache_hit_tokens')
    facts.cacheWriteTokens = countAt(details, 'cache_write_tokens')
    facts.inputTokens = withoutCached(
      countAt(usage, 'prompt_tokens'),
      facts.cacheReadTokens,
      facts.cacheWriteTokens,
    )
  }
  facts.outputTokens = countAt(usage, 'completion_tokens') ?? facts.outputTokens
  const choice = firstRecordAt(part, 'choices')
  markStop(facts, textAt(choice, 'finish_reason'))
  const reply = isRecord(choice.delta)
    ? choice.delta
    : recordAt(choice, 'message')
  if (textAt(reply, 'refusal')) facts.isRefused = true
}

const RESPONSES_LAST_PARTS = new Set([
  'response.completed',
  'response.incomplete',
  'response.failed',
])

function readResponsesPart(part: Json, facts: AnswerFacts): void {
  const type = textAt(part, 'type') ?? ''
  if (type.startsWith('response.refusal')) facts.isRefused = true
  const response = isRecord(part.response) ? part.response : part
  facts.model = textAt(response, 'model') ?? facts.model
  const usage = recordAt(response, 'usage')
  if (countAt(usage, 'input_tokens') !== null) {
    const details = recordAt(usage, 'input_tokens_details')
    facts.cacheReadTokens = countAt(details, 'cached_tokens')
    facts.cacheWriteTokens = countAt(details, 'cache_write_tokens')
    facts.inputTokens = withoutCached(
      countAt(usage, 'input_tokens'),
      facts.cacheReadTokens,
      facts.cacheWriteTokens,
    )
    facts.outputTokens = countAt(usage, 'output_tokens')
  }
  if (type === 'response.failed') {
    const error = recordAt(response, 'error')
    facts.errorKind = classifyHttpError(500, JSON.stringify(error))
  }
  if (RESPONSES_LAST_PARTS.has(type)) {
    facts.isFinished = true
    facts.isLastPart = true
  }
}

function readGeminiPart(part: Json, facts: AnswerFacts): void {
  facts.model = textAt(part, 'modelVersion') ?? facts.model
  const usage = recordAt(part, 'usageMetadata')
  const promptTokens = countAt(usage, 'promptTokenCount')
  if (promptTokens !== null) {
    const toolPromptTokens = countAt(usage, 'toolUsePromptTokenCount') ?? 0
    facts.cacheReadTokens = countAt(usage, 'cachedContentTokenCount')
    facts.inputTokens = withoutCached(
      promptTokens + toolPromptTokens,
      facts.cacheReadTokens,
      null,
    )
  }
  const answered = countAt(usage, 'candidatesTokenCount')
  const thought = countAt(usage, 'thoughtsTokenCount')
  if (answered !== null || thought !== null) {
    facts.outputTokens = (answered ?? 0) + (thought ?? 0)
  }
  markStop(facts, textAt(firstRecordAt(part, 'candidates'), 'finishReason'))
  if (textAt(recordAt(part, 'promptFeedback'), 'blockReason')) {
    facts.isFinished = true
    facts.isRefused = true
  }
}

const READ_PART: Record<WireFormat, (part: Json, facts: AnswerFacts) => void> =
  {
    anthropic: readAnthropicPart,
    chat: readChatPart,
    responses: readResponsesPart,
    gemini: readGeminiPart,
  }

const FALLBACK_ERROR_STATUS = 500
const ANSWER_TEXT_FIELDS = new Set([
  'content',
  'text',
  'thinking',
  'reasoning',
  'reasoning_content',
  'arguments',
  'partial_json',
  'delta',
])

function countAnswerChars(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + countAnswerChars(item), 0)
  }
  if (!isRecord(value)) return 0
  return Object.entries(value).reduce((sum, [field, item]) => {
    if (typeof item !== 'string') return sum + countAnswerChars(item)
    return ANSWER_TEXT_FIELDS.has(field) ? sum + item.length : sum
  }, 0)
}

export function estimateAnswerTokens(facts: AnswerFacts): number {
  return Math.ceil(facts.answerChars / CHARS_PER_TOKEN)
}

function readPart(format: WireFormat, part: Json, facts: AnswerFacts): void {
  if (isRecord(part.error) && !RESPONSES_LAST_PARTS.has(String(part.type))) {
    const error = part.error
    const status = Number(error.code ?? error.status)
    facts.errorKind = classifyHttpError(
      status >= 400 && status <= 599 ? status : FALLBACK_ERROR_STATUS,
      JSON.stringify(error),
    )
    return
  }
  facts.answerChars += countAnswerChars(part)
  READ_PART[format](part, facts)
}

export function classifyHttpError(
  status: number,
  text: string,
): RequestErrorKind {
  if (status === 413 || CONTEXT_OVERFLOW_TEXT.test(text)) {
    return 'prompt_too_long'
  }
  if (status === 401 || status === 403) return 'auth'
  if (status === 404 || (status < 500 && MODEL_NOT_FOUND_TEXT.test(text))) {
    return 'model_not_found'
  }
  if (status === 429) return 'rate_limited'
  if (status === 503 || status === 529 || OVERLOADED_TEXT.test(text)) {
    return 'overloaded'
  }
  if (status === 502) return 'connection_failed'
  if (status === 408 || status === 504) return 'timeout'
  return status >= 500 ? 'bad_response' : 'other'
}

export type AnswerReader = {
  push: (chunk: Uint8Array) => void
  end: () => void
  facts: AnswerFacts
}

const EVENT_STREAM_CONTENT_TYPE = 'application/vnd.amazon.eventstream'
const EVENT_STREAM_PAYLOAD = /"bytes":"([A-Za-z0-9+/=]+)"/g
const LAST_LINE = '[DONE]'

function isCompleteDataLine(line: string): boolean {
  const data = line.slice('data:'.length).trim()
  return data === LAST_LINE || parseJsonRecord(data) !== null
}

function createLineReader(format: WireFormat, facts: AnswerFacts) {
  let pending = ''
  let isWholeJson: boolean | null = null

  function readLine(line: string): void {
    if (!line.startsWith('data:')) return
    const data = line.slice('data:'.length).trim()
    if (data === LAST_LINE) {
      facts.isFinished = true
      facts.isLastPart = true
      return
    }
    if (data === '') return
    const part = parseJsonRecord(data)
    if (part) readPart(format, part, facts)
    else facts.errorKind = 'bad_response'
  }

  return {
    push(text: string): void {
      pending += text
      if (isWholeJson === null && pending.trim() !== '') {
        isWholeJson = pending.trimStart().startsWith('{')
      }
      if (isWholeJson) return
      const lines = pending.split(/\r\n|\n|\r/)
      pending = lines.pop() ?? ''
      lines.forEach(readLine)
    },
    end(): void {
      if (!isWholeJson) {
        if (isCompleteDataLine(pending)) readLine(pending)
        return
      }
      const part = parseJsonRecord(pending)
      if (!part) {
        facts.errorKind = 'bad_response'
        return
      }
      readPart(format, part, facts)
      if (facts.errorKind === null) facts.isFinished = true
    },
  }
}

function createEventStreamReader(format: WireFormat, facts: AnswerFacts) {
  let pending = ''
  return {
    push(text: string): void {
      pending += text
      let consumed = 0
      for (const match of pending.matchAll(EVENT_STREAM_PAYLOAD)) {
        const decoded = Buffer.from(match[1]!, 'base64').toString('utf8')
        const part = parseJsonRecord(decoded)
        if (part) readPart(format, part, facts)
        consumed = match.index + match[0].length
      }
      pending = pending.slice(consumed)
    },
    end(): void {},
  }
}

export function createAnswerReader(
  format: WireFormat,
  contentType: string | null,
): AnswerReader {
  const facts = emptyAnswerFacts()
  const isEventStream = contentType?.includes(EVENT_STREAM_CONTENT_TYPE)
  const decoder = new TextDecoder(isEventStream ? 'latin1' : 'utf-8')
  const reader = isEventStream
    ? createEventStreamReader(format, facts)
    : createLineReader(format, facts)
  return {
    facts,
    push(chunk) {
      reader.push(decoder.decode(chunk, { stream: true }))
    },
    end: () => reader.end(),
  }
}
