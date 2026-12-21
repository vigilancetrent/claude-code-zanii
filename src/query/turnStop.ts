import { appendFile } from 'fs/promises'
import { join } from 'path'
import { logForDebugging } from '../utils/debug.js'
import { getClaudeConfigHomeDir } from '../utils/envUtils.js'
import type { Terminal } from './transitions.js'

export type TurnStopReason =
  | 'normal'
  | 'interrupted'
  | 'failure'
  | 'crash'
  | 'limit'
  | 'guardrail'
  | 'hook'
  | 'unknown'

export type TurnStop = {
  reason: TurnStopReason
  needsInvestigation: boolean
  detail: string
}

const QUIET: TurnStopReason[] = ['normal', 'interrupted', 'hook']

function reasonFor(terminal: Terminal | undefined, threw: boolean) {
  if (threw) return 'crash'
  switch (terminal?.reason) {
    case 'completed':
      return 'normal'
    case 'aborted_streaming':
    case 'aborted_tools':
      return 'interrupted'
    case 'stop_hook_prevented':
    case 'hook_stopped':
      return 'hook'
    case 'blocking_limit':
    case 'prompt_too_long':
    case 'max_turns':
    case 'repeated_tool_call':
      return 'limit'
    case 'image_error':
      return 'failure'
    case 'model_error': {
      const error = String(terminal.error ?? '')
      if (error === 'rate_limit' || error === 'max_output_tokens')
        return 'limit'
      if (/refus|guardrail|policy/i.test(error)) return 'guardrail'
      return 'failure'
    }
    default:
      return 'unknown'
  }
}

export function classifyTurnStop(
  terminal: Terminal | undefined,
  thrownError?: unknown,
  threw = thrownError !== undefined,
): TurnStop {
  const reason = reasonFor(terminal, threw)
  const parts = [terminal?.reason ?? 'none']
  if (terminal?.reason === 'model_error' && terminal.error !== undefined)
    parts.push(String(terminal.error))
  if (threw) parts.push(String(thrownError))
  return {
    reason,
    needsInvestigation: !QUIET.includes(reason),
    detail: parts.join(': ').slice(0, 300),
  }
}

export function recordTurnStop(
  stop: TurnStop,
  context: { sessionId: string; querySource: string },
): void {
  const line = `TURN_STOP reason=${stop.reason} needs_investigation=${stop.needsInvestigation} source=${context.querySource} detail=${stop.detail}`
  logForDebugging(line, stop.needsInvestigation ? { level: 'warn' } : undefined)
  if (!stop.needsInvestigation || process.env.NODE_ENV === 'test') return
  const entry = JSON.stringify({
    at: new Date().toISOString(),
    session: context.sessionId,
    source: context.querySource,
    reason: stop.reason,
    detail: stop.detail,
  })
  void appendFile(
    join(getClaudeConfigHomeDir(), 'turn-stops.log'),
    `${entry}\n`,
  ).catch(() => {})
}
