import { appendFile, readFile } from 'fs/promises'
import { join } from 'path'
import { getSessionId } from '../bootstrap/state.js'
import { logForDebugging } from './debug.js'
import { getClaudeConfigHomeDir } from './envUtils.js'

export type HarnessEventName =
  | 'request_retry'
  | 'provider_fallback'
  | 'model_fallback'
  | 'helper_model_fallback'
  | 'thinking_limit'
  | 'tool_call_recovered'
  | 'tool_input_repaired'
  | 'repeat_warning'
  | 'repeat_stop'
  | 'empty_reply'
  | 'open_tasks'
  | 'final_check'
  | 'evidence_check'
  | 'intent_nudge'
  | 'long_job'
  | 'goal_continuation'
  | 'stalled_tool'
  | 'file_claim_conflict'
  | 'agent_idle_stop'
  | 'subagent_unfinished'
  | 'main_unfinished'
  | 'tool_results_trimmed'
  | 'auto_batch_review'
  | 'memory_recall_unparsed'
  | 'dream_backup_failed'
  | 'edit_failed'
  | 'edit_repaired'
  | 'turn'

export type TurnMetrics = {
  model: string
  wallMs: number
  apiMs?: number
  toolCalls: number
  toolFailures: number
  verdict?: 'checked' | 'failed' | 'unchecked'
}

export type HarnessEvent = {
  at: string
  session: string
  event: HarnessEventName
  detail: string
  turn?: TurnMetrics
}

const MAX_DETAIL_CHARS = 200

export function harnessEventsPath(): string {
  return join(getClaudeConfigHomeDir(), 'harness-events.jsonl')
}

export function recordHarnessEvent(
  event: HarnessEventName,
  detail = '',
  turn?: TurnMetrics,
): void {
  logForDebugging(`[harness] ${event} ${detail}`)
  if (process.env.NODE_ENV === 'test') return
  const entry: HarnessEvent = {
    at: new Date().toISOString(),
    session: getSessionId(),
    event,
    detail: detail.slice(0, MAX_DETAIL_CHARS),
    ...(turn ? { turn } : {}),
  }
  void appendFile(harnessEventsPath(), `${JSON.stringify(entry)}\n`).catch(
    error => logForDebugging(`[harness] event was not saved: ${String(error)}`),
  )
}

export function parseHarnessEvents(
  text: string,
  since: number,
): HarnessEvent[] {
  return text.split('\n').flatMap(line => {
    try {
      const event = JSON.parse(line) as HarnessEvent
      return Date.parse(event.at) >= since ? [event] : []
    } catch {
      return []
    }
  })
}

export async function readHarnessEvents(
  since: number,
): Promise<HarnessEvent[]> {
  const text = await readFile(harnessEventsPath(), 'utf8').catch(() => '')
  return parseHarnessEvents(text, since)
}
