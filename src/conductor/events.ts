import { createHash } from 'crypto'
import { appendFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { ndjsonSafeStringify } from '../cli/ndjsonSafeStringify.js'
import { scrubText } from '../services/skillLearning/observationStore.js'
import { writeToStdout } from '../utils/process.js'
import {
  type ConductorEventFields,
  type ConductorEventType,
  EVENTS_FORMAT_VERSION,
} from './eventSchema.js'

export const SUMMARY_MAX_CHARS = 2000
export const ERROR_MAX_CHARS = 500
const SCRUB_MAX_CHARS = 100_000

export type EventsWriter = {
  write: <T extends ConductorEventType>(
    type: T,
    fields: ConductorEventFields<T>,
  ) => void
}

export function redactForEvents(text: string, maxChars: number): string {
  const scrubbed = scrubText(text, SCRUB_MAX_CHARS) ?? ''
  return scrubbed.slice(0, maxChars)
}

function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}

export function canonicalHash(value: unknown): string {
  const canonical = JSON.stringify(value ?? null, sortKeys)
  return createHash('sha256').update(canonical).digest('hex')
}

export function createEventsWriter(options: {
  path: string
  jobId: string
  attempt: number
  now?: () => number
  writeLine?: (line: string) => void
}): EventsWriter {
  const now = options.now ?? (() => Date.now() / 1000)
  const writeLine = options.writeLine ?? writeToStdout
  let lastSequence = 0
  mkdirSync(dirname(options.path), { recursive: true })

  function writeCopy(type: string, event: unknown): void {
    try {
      appendFileSync(options.path, `${ndjsonSafeStringify(event)}\n`)
    } catch (error) {
      process.stderr.write(
        `ccz: cannot write Conductor event ${type}: ${error instanceof Error ? error.message : String(error)}\n`,
      )
    }
  }

  return {
    write(type, fields) {
      lastSequence += 1
      const event = {
        v: EVENTS_FORMAT_VERSION,
        seq: lastSequence,
        type,
        at: now(),
        job_id: options.jobId,
        attempt: options.attempt,
        ...fields,
      }
      writeLine(`${ndjsonSafeStringify({ type: 'conductor', event })}\n`)
      writeCopy(type, event)
    },
  }
}
