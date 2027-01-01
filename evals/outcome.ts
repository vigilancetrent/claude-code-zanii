import type { Finished } from './processes'
import type { Result } from './results'
import type { CheckResult } from './workspace'

const MAX_ERROR_CHARS = 300

const AGENT_TOOLS = new Set(['Agent', 'Task', 'Workflow'])
const STREAM_TYPES_BEFORE_A_MODEL_REPLY = new Set(['user', 'system'])

type Usage = Record<string, number | undefined>
type ModelUsage = {
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
}
type Block = { type?: string; id?: string; name?: string }

type StreamEvent = {
  type?: string
  subtype?: string
  model?: string
  is_error?: boolean
  result?: unknown
  errors?: unknown
  num_turns?: number
  duration_api_ms?: number
  message?: { id?: string; content?: unknown; usage?: Usage }
  usage?: Usage
  modelUsage?: Record<string, ModelUsage>
}

export type TokenTotals = {
  inputTokens: number
  cachedTokens: number
  outputTokens: number
}

export type AgentReport = TokenTotals & {
  started: boolean
  finished: boolean
  model?: string
  turns: number
  requests: number
  agentCalls: number
  apiSeconds?: number
  answer: string
  error: string
}

export type StreamStamp = { type: string; atMs: number }

export function readEvents(stdout: string): StreamEvent[] {
  return stdout.split('\n').flatMap(line => {
    try {
      const event: unknown = JSON.parse(line)
      return typeof event === 'object' && event !== null
        ? [event as StreamEvent]
        : []
    } catch {
      return []
    }
  })
}

function errorText({ result, errors, subtype }: StreamEvent): string {
  const listed = Array.isArray(errors) ? errors.join('; ') : ''
  return String(result || listed || subtype || 'unknown error').slice(
    0,
    MAX_ERROR_CHARS,
  )
}

const NO_TOKENS: TokenTotals = {
  inputTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
}

function addTokens(sum: TokenTotals, more: TokenTotals): TokenTotals {
  return {
    inputTokens: sum.inputTokens + more.inputTokens,
    cachedTokens: sum.cachedTokens + more.cachedTokens,
    outputTokens: sum.outputTokens + more.outputTokens,
  }
}

function tokensOfRequest(usage: Usage = {}): TokenTotals {
  const cached = usage.cache_read_input_tokens ?? 0
  return {
    inputTokens:
      (usage.input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      cached,
    cachedTokens: cached,
    outputTokens: usage.output_tokens ?? 0,
  }
}

function tokensOfModel(usage: ModelUsage): TokenTotals {
  const cached = usage.cacheReadInputTokens ?? 0
  return {
    inputTokens:
      (usage.inputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0) + cached,
    cachedTokens: cached,
    outputTokens: usage.outputTokens ?? 0,
  }
}

function requestsOf(events: StreamEvent[]): Map<string, Usage | undefined> {
  const requests = new Map<string, Usage | undefined>()
  for (const { type, message } of events)
    if (type === 'assistant' && message?.id)
      requests.set(message.id, message.usage ?? requests.get(message.id))
  return requests
}

function totalTokens(
  report: StreamEvent | undefined,
  requests: Map<string, Usage | undefined>,
): TokenTotals {
  const models = Object.values(report?.modelUsage ?? {})
  if (models.length) return models.map(tokensOfModel).reduce(addTokens)
  if (report?.usage) return tokensOfRequest(report.usage)
  return [...requests.values()]
    .map(tokensOfRequest)
    .reduce(addTokens, NO_TOKENS)
}

function countAgentCalls(events: StreamEvent[]): number {
  const calls = new Set<string>()
  for (const { type, message } of events) {
    if (type !== 'assistant' || !Array.isArray(message?.content)) continue
    for (const block of message.content as Block[])
      if (block.type === 'tool_use' && AGENT_TOOLS.has(block.name ?? ''))
        calls.add(block.id ?? `call ${calls.size}`)
  }
  return calls.size
}

export function readReport(stdout: string): AgentReport {
  const events = readEvents(stdout)
  const report = events.findLast(event => event.type === 'result')
  const requests = requestsOf(events)
  return {
    started: events.length > 0,
    finished: Boolean(report),
    model: events.find(event => event.subtype === 'init')?.model,
    turns: report?.num_turns ?? 0,
    requests: requests.size,
    agentCalls: countAgentCalls(events),
    ...totalTokens(report, requests),
    ...(typeof report?.duration_api_ms === 'number'
      ? { apiSeconds: Math.round(report.duration_api_ms / 1000) }
      : {}),
    answer: typeof report?.result === 'string' ? report.result.trim() : '',
    error: report?.is_error ? errorText(report) : '',
  }
}

export function createStreamClock(now: () => number = Date.now): {
  take: (chunk: Buffer | string) => void
  stamps: StreamStamp[]
} {
  const stamps: StreamStamp[] = []
  let rest = ''
  return {
    stamps,
    take(chunk) {
      const lines = (rest + chunk.toString()).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        const type = readEvents(line)[0]?.type
        if (type) stamps.push({ type, atMs: now() })
      }
    },
  }
}

export function modelWaitMs(
  stamps: StreamStamp[],
  startedMs: number,
  endedMs: number,
): number {
  let waited = 0
  let previous = startedMs
  for (const { type, atMs } of stamps) {
    if (type === 'assistant') waited += atMs - previous
    previous = atMs
  }
  const last = stamps.at(-1)
  if (last && STREAM_TYPES_BEFORE_A_MODEL_REPLY.has(last.type))
    waited += endedMs - previous
  return Math.max(0, waited)
}

function lastLine(text: string): string {
  return (text.trim().split('\n').at(-1) ?? '').slice(0, MAX_ERROR_CHARS)
}

function findProblem(
  agent: Finished,
  report: AgentReport,
): Pick<Result, 'outcome' | 'reason'> | undefined {
  if (agent.spawnError)
    return { outcome: 'not started', reason: agent.spawnError }
  if (agent.timedOut)
    return { outcome: 'timeout', reason: 'the time limit was reached' }
  if (!report.started)
    return {
      outcome: 'not started',
      reason: `ccz ended with code ${agent.code} before the first event: ${lastLine(agent.stderr) || 'no message'}`,
    }
  if (report.error && report.outputTokens === 0)
    return {
      outcome: 'not started',
      reason: `the model never answered: ${report.error}`,
    }
  if (report.error) return { outcome: 'model error', reason: report.error }
  if (!report.finished || agent.code !== 0)
    return {
      outcome: 'crash',
      reason: `ccz ended with code ${agent.code}${report.finished ? '' : ' without a report'}: ${lastLine(agent.stderr) || 'no message'}`,
    }
  if (!report.answer)
    return { outcome: 'empty answer', reason: 'the final answer is empty' }
  return undefined
}

export function judgeRun(
  agent: Finished,
  report: AgentReport,
  check: CheckResult,
): Pick<Result, 'passed' | 'outcome' | 'reason'> {
  const problem = findProblem(agent, report)
  if (problem)
    return {
      passed: false,
      outcome: problem.outcome,
      reason: `${problem.reason}${check.passed ? ' (the hidden check passed)' : ''}`,
    }
  return check.passed
    ? { passed: true, outcome: 'passed', reason: '' }
    : { passed: false, outcome: 'wrong answer', reason: check.reason }
}
