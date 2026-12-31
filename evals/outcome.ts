import type { Finished } from './processes'
import type { Result } from './results'
import type { CheckResult } from './workspace'

const MAX_ERROR_CHARS = 300

type StreamEvent = {
  type?: string
  subtype?: string
  model?: string
  is_error?: boolean
  result?: unknown
  errors?: unknown
  num_turns?: number
  message?: { content?: unknown }
  usage?: Record<string, number | undefined>
}

export type AgentReport = {
  started: boolean
  finished: boolean
  model?: string
  turns: number
  inputTokens: number
  outputTokens: number
  answer: string
  error: string
}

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

export function readReport(stdout: string): AgentReport {
  const events = readEvents(stdout)
  const report = events.findLast(event => event.type === 'result')
  const usage = report?.usage ?? {}
  return {
    started: events.length > 0,
    finished: Boolean(report),
    model: events.find(event => event.subtype === 'init')?.model,
    turns: report?.num_turns ?? 0,
    inputTokens:
      (usage.input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens ?? 0,
    answer: typeof report?.result === 'string' ? report.result.trim() : '',
    error: report?.is_error ? errorText(report) : '',
  }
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
