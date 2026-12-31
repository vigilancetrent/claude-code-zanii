import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import {
  buildEventsJsonSchema,
  EVENTS_FORMAT_VERSION,
  fingerprintOf,
} from '../src/conductor/eventSchema.ts'

const SCHEMA_FOLDER = resolve(import.meta.dir, '..', 'schema')
const SCHEMA_PATH = join(
  SCHEMA_FOLDER,
  `conductor-events-v${EVENTS_FORMAT_VERSION}.json`,
)
const FINGERPRINTS_PATH = join(
  SCHEMA_FOLDER,
  'conductor-events-fingerprints.json',
)

function readFingerprints(): Record<string, string> {
  if (!existsSync(FINGERPRINTS_PATH)) return {}
  return JSON.parse(readFileSync(FINGERPRINTS_PATH, 'utf8'))
}

function toFileText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

const schema = buildEventsJsonSchema()
const fingerprint = fingerprintOf(schema)
const fingerprints = readFingerprints()
const published = fingerprints[EVENTS_FORMAT_VERSION]

if (published && published !== fingerprint) {
  console.error(
    `The event fields changed but EVENTS_FORMAT_VERSION is still ${EVENTS_FORMAT_VERSION}. Raise the version first.`,
  )
  process.exit(1)
}

mkdirSync(SCHEMA_FOLDER, { recursive: true })
writeFileSync(SCHEMA_PATH, toFileText(schema))
writeFileSync(
  FINGERPRINTS_PATH,
  toFileText({ ...fingerprints, [EVENTS_FORMAT_VERSION]: fingerprint }),
)
const formatted = Bun.spawnSync([
  'bunx',
  'biome',
  'format',
  '--write',
  SCHEMA_PATH,
  FINGERPRINTS_PATH,
])
if (formatted.exitCode !== 0) {
  console.error(formatted.stderr.toString())
  process.exit(1)
}
console.log(`Wrote ${SCHEMA_PATH}`)
