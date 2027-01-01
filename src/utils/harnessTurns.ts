import { getTotalAPIDuration } from '../bootstrap/state.js'
import { isEnvDefinedFalsy } from './envUtils.js'
import {
  type HarnessEvent,
  recordHarnessEvent,
  type TurnMetrics,
} from './harnessEvents.js'

const MEDIAN_SHARE = 0.5
const NINETIETH_SHARE = 0.9

type TurnBlock = { type?: string; is_error?: boolean }
type TurnMessage = { type?: string; message?: { content?: unknown } }

export type TurnStats = {
  turns: number
  medianMs: number
  p90Ms: number
  modelWaitShare: number | null
  toolCalls: number
  toolFailures: number
  checked: number
  failed: number
  unchecked: number
  noVerdict: number
}

let apiMsAtTurnStart: number | undefined

export function markTurnStart(): void {
  apiMsAtTurnStart = getTotalAPIDuration()
}

export function countToolCalls(messages: TurnMessage[]): {
  toolCalls: number
  toolFailures: number
} {
  let toolCalls = 0
  let toolFailures = 0
  for (const message of messages) {
    const content = message.message?.content
    if (!Array.isArray(content)) continue
    for (const block of content as TurnBlock[]) {
      if (message.type === 'assistant' && block.type === 'tool_use') toolCalls++
      if (
        message.type === 'user' &&
        block.type === 'tool_result' &&
        block.is_error
      )
        toolFailures++
    }
  }
  return { toolCalls, toolFailures }
}

export function recordTurnMetrics(turn: {
  model: string
  wallMs: number
  messages: TurnMessage[]
  verdict?: TurnMetrics['verdict']
}): void {
  if (isEnvDefinedFalsy(process.env.CCZ_TURN_METRICS)) return
  if (!turn.messages.some(message => message.type === 'assistant')) return
  const apiMs =
    apiMsAtTurnStart === undefined
      ? undefined
      : Math.max(0, getTotalAPIDuration() - apiMsAtTurnStart)
  apiMsAtTurnStart = undefined
  recordHarnessEvent('turn', '', {
    model: turn.model,
    wallMs: Math.max(0, Math.round(turn.wallMs)),
    ...(apiMs === undefined ? {} : { apiMs: Math.round(apiMs) }),
    ...countToolCalls(turn.messages),
    ...(turn.verdict ? { verdict: turn.verdict } : {}),
  })
}

export function percentile(values: number[], share: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil(share * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!
}

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

function statsOf(turns: Partial<TurnMetrics>[]): TurnStats {
  const wall = turns.map(turn => count(turn.wallMs))
  const timed = turns.filter(turn => typeof turn.apiMs === 'number')
  const timedWall = timed.reduce((sum, turn) => sum + count(turn.wallMs), 0)
  const sum = (pick: (turn: Partial<TurnMetrics>) => unknown) =>
    turns.reduce((total, turn) => total + count(pick(turn)), 0)
  const withVerdict = (verdict: TurnMetrics['verdict']) =>
    turns.filter(turn => turn.verdict === verdict).length
  const checked = withVerdict('checked')
  const failed = withVerdict('failed')
  const unchecked = withVerdict('unchecked')
  return {
    turns: turns.length,
    medianMs: percentile(wall, MEDIAN_SHARE),
    p90Ms: percentile(wall, NINETIETH_SHARE),
    modelWaitShare: timedWall
      ? Math.min(
          1,
          timed.reduce((total, turn) => total + count(turn.apiMs), 0) /
            timedWall,
        )
      : null,
    toolCalls: sum(turn => turn.toolCalls),
    toolFailures: sum(turn => turn.toolFailures),
    checked,
    failed,
    unchecked,
    noVerdict: turns.length - checked - failed - unchecked,
  }
}

export function summarizeTurns(
  events: HarnessEvent[],
): Record<string, TurnStats> {
  const byModel = new Map<string, Partial<TurnMetrics>[]>()
  for (const { event, turn } of events) {
    if (event !== 'turn' || typeof turn !== 'object' || turn === null) continue
    const model = typeof turn.model === 'string' ? turn.model : 'unknown'
    byModel.set(model, [...(byModel.get(model) ?? []), turn])
  }
  return Object.fromEntries(
    [...byModel].map(([model, turns]) => [model, statsOf(turns)]),
  )
}
