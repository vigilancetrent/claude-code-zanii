import type { Continue, Terminal } from '../query/transitions.js'
import type { FinalStatus, StopCode } from './eventSchema.js'
import type { MainAnswer } from './requestLedger.js'

export const STATUS_OF_STOP_CODE: Record<StopCode, FinalStatus> = {
  finished: 'done',
  needs_person: 'needs_you',
  stuck: 'failed',
  out_of_budget: 'failed',
  refused: 'failed',
  model_down: 'failed',
  context_full: 'failed',
  interrupted: 'stopped',
  internal_error: 'failed',
}

export const STOPS_WITH_EXIT_CODE_ZERO = new Set<StopCode>([
  'finished',
  'needs_person',
])

export const STOP_CODE_OF_TERMINAL: Record<Terminal['reason'], StopCode> = {
  completed: 'finished',
  stop_hook_prevented: 'finished',
  blocking_limit: 'context_full',
  prompt_too_long: 'context_full',
  repeated_tool_call: 'stuck',
  max_turns: 'stuck',
  session_limit: 'out_of_budget',
  aborted_streaming: 'interrupted',
  aborted_tools: 'interrupted',
  hook_stopped: 'interrupted',
  image_error: 'internal_error',
  model_error: 'internal_error',
}

export const CONTINUE_REASONS: Record<Continue['reason'], true> = {
  collapse_drain_retry: true,
  reactive_compact_retry: true,
  tool_result_trim_retry: true,
  max_output_tokens_escalate: true,
  max_output_tokens_recovery: true,
  stop_hook_blocking: true,
  token_budget_continuation: true,
  empty_reply_retry: true,
  open_tasks_reminder: true,
  next_turn: true,
}

export const STOP_CODE_OF_RESULT_SUBTYPE: Record<string, StopCode> = {
  error_max_turns: 'stuck',
  error_max_structured_output_retries: 'stuck',
  error_max_budget_usd: 'out_of_budget',
  error_session_limit: 'out_of_budget',
}

const OUTPUT_LIMIT_ERROR = 'max_output_tokens'
const NEEDS_PERSON_LINE = /^NEEDS YOU/m

export type RunOutcome = {
  resultSubtype: string | null
  isErrorResult: boolean
  finalText: string
  terminal: Terminal | undefined
  mainAnswer: MainAnswer | null
  isLimitReached: boolean
  isInterrupted: boolean
}

export type StopDecision = { stopCode: StopCode; detail: string | null }

function stopCodeOfFailedAnswer(answer: MainAnswer): StopCode {
  switch (answer.errorKind) {
    case 'prompt_too_long':
      return 'context_full'
    case 'auth':
    case 'other':
      return 'internal_error'
    default:
      return 'model_down'
  }
}

function describeFailure(outcome: RunOutcome): string {
  const terminal = outcome.terminal
  const parts = [terminal?.reason ?? outcome.resultSubtype ?? 'no result']
  if (outcome.mainAnswer?.errorKind) parts.push(outcome.mainAnswer.errorKind)
  if (terminal?.reason === 'model_error' && terminal.error !== undefined) {
    parts.push(String(terminal.error))
  }
  return parts.join(': ')
}

function stopCodeOfModelError(outcome: RunOutcome): StopCode {
  const { mainAnswer, terminal } = outcome
  if (mainAnswer && !mainAnswer.ok) return stopCodeOfFailedAnswer(mainAnswer)
  const error = terminal?.reason === 'model_error' ? terminal.error : undefined
  return error === OUTPUT_LIMIT_ERROR ? 'stuck' : 'internal_error'
}

function stopCodeOfCompletedRun(outcome: RunOutcome): StopCode {
  const { mainAnswer, isErrorResult, finalText } = outcome
  if (mainAnswer && !mainAnswer.ok) return stopCodeOfFailedAnswer(mainAnswer)
  if (isErrorResult) return 'internal_error'
  return NEEDS_PERSON_LINE.test(finalText) ? 'needs_person' : 'finished'
}

export function decideStop(outcome: RunOutcome): StopDecision {
  if (outcome.isLimitReached) {
    return { stopCode: 'out_of_budget', detail: 'max_total_tokens' }
  }
  if (outcome.isInterrupted) return { stopCode: 'interrupted', detail: null }
  const detail = describeFailure(outcome)
  if (outcome.resultSubtype === null) {
    return { stopCode: 'internal_error', detail }
  }
  const subtypeCode = STOP_CODE_OF_RESULT_SUBTYPE[outcome.resultSubtype]
  if (subtypeCode)
    return { stopCode: subtypeCode, detail: outcome.resultSubtype }
  if (outcome.mainAnswer?.isRefused) return { stopCode: 'refused', detail }
  const reason = outcome.terminal?.reason
  if (reason === undefined) return { stopCode: 'internal_error', detail }
  if (reason === 'model_error') {
    return { stopCode: stopCodeOfModelError(outcome), detail }
  }
  const terminalCode = STOP_CODE_OF_TERMINAL[reason]
  if (terminalCode !== 'finished') return { stopCode: terminalCode, detail }
  const stopCode = stopCodeOfCompletedRun(outcome)
  const isDone = STOPS_WITH_EXIT_CODE_ZERO.has(stopCode)
  return { stopCode, detail: isDone ? null : detail }
}
