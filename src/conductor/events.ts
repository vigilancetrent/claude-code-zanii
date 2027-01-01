import { createHash } from 'crypto'
import { appendFileSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import { ndjsonSafeStringify } from '../cli/ndjsonSafeStringify.js'
import { scrubText } from '../services/skillLearning/observationStore.js'
import { replaceSecrets } from '../services/teamMemorySync/secretScanner.js'
import { writeToStdout } from '../utils/process.js'
import {
  type ConductorEventFields,
  type ConductorEventType,
  EVENTS_FORMAT_VERSION,
} from './eventSchema.js'

export const SUMMARY_MAX_CHARS = 2000
export const ERROR_MAX_CHARS = 500
const SCRUB_MAX_CHARS = 100_000
const REDACTED = '[REDACTED]'
const SIGN_IN_HEADER = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi
const MIN_SECRET_CHARS = 12
const SECRET_ENV_NAME = /(?:API_?KEY|TOKEN|SECRET|PASSWORD|PRIVATE_KEY)$/i

export type EventsWriter = {
  write: <T extends ConductorEventType>(
    type: T,
    fields: ConductorEventFields<T>,
  ) => void
}

function secretValuesFromEnv(): string[] {
  return Object.entries(process.env).flatMap(([name, value]) =>
    SECRET_ENV_NAME.test(name) && value && value.length >= MIN_SECRET_CHARS
      ? [value]
      : [],
  )
}

export function redactForEvents(text: string, maxChars: number): string {
  let redacted = text.slice(0, SCRUB_MAX_CHARS)
  for (const secret of secretValuesFromEnv()) {
    redacted = redacted.replaceAll(secret, REDACTED)
  }
  redacted = replaceSecrets(redacted, REDACTED).replace(
    SIGN_IN_HEADER,
    `$1 ${REDACTED}`,
  )
  const scrubbed = scrubText(redacted, SCRUB_MAX_CHARS) ?? ''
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
