import { appendFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { scrubText } from '../services/skillLearning/observationStore.js'

export const EVENTS_FORMAT_VERSION = 1
export const SUMMARY_MAX_CHARS = 2000
export const ERROR_MAX_CHARS = 500
const SCRUB_MAX_CHARS = 100_000

export type FinalStatus = 'done' | 'needs_you' | 'failed' | 'stopped'

export type EventsWriter = {
  write: (type: string, fields: Record<string, unknown>) => void
}

export function redactForEvents(text: string, maxChars: number): string {
  const scrubbed = scrubText(text, SCRUB_MAX_CHARS) ?? ''
  return scrubbed.slice(0, maxChars)
}

export function createEventsWriter(options: {
  path: string
  jobId: string
  attempt: number | null
  now?: () => number
}): EventsWriter {
  const now = options.now ?? (() => Date.now() / 1000)
  mkdirSync(dirname(options.path), { recursive: true })
  return {
    write(type, fields) {
      const line = {
        v: EVENTS_FORMAT_VERSION,
        type,
        at: now(),
        job_id: options.jobId,
        attempt: options.attempt,
        ...fields,
      }
      try {
        appendFileSync(options.path, `${JSON.stringify(line)}\n`)
      } catch (error) {
        process.stderr.write(
          `ccz: cannot write Conductor event ${type}: ${error instanceof Error ? error.message : String(error)}\n`,
        )
      }
    },
  }
}

const NEEDS_YOU_LINE = /^NEEDS YOU/m

export function decideFinalStatus(outcome: {
  stopped: boolean
  failed: boolean
  lastAssistantText: string
}): FinalStatus {
  if (outcome.stopped) return 'stopped'
  if (outcome.failed) return 'failed'
  if (NEEDS_YOU_LINE.test(outcome.lastAssistantText)) return 'needs_you'
  return 'done'
}
