import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import {
  buildEventsJsonSchema,
  CONDUCTOR_EVENT_TYPES,
  EVENTS_FORMAT_VERSION,
  fingerprintOf,
} from '../eventSchema.js'

const SCHEMA_FOLDER = resolve(import.meta.dir, '..', '..', '..', 'schema')

function readSchemaFile(name: string) {
  return JSON.parse(readFileSync(join(SCHEMA_FOLDER, name), 'utf8'))
}

describe('published event format', () => {
  test('the committed schema is what the code generates', () => {
    expect(
      readSchemaFile(`conductor-events-v${EVENTS_FORMAT_VERSION}.json`),
    ).toEqual(JSON.parse(JSON.stringify(buildEventsJsonSchema())))
  })

  test('the fields of a published version never change', () => {
    const fingerprints = readSchemaFile('conductor-events-fingerprints.json')
    expect(fingerprints[EVENTS_FORMAT_VERSION]).toBe(
      fingerprintOf(buildEventsJsonSchema()),
    )
  })

  test('holds every event type of the contract', () => {
    expect([...CONDUCTOR_EVENT_TYPES].sort()).toEqual([
      'claims',
      'final',
      'grant',
      'prompt_parts',
      'question',
      'request',
      'sentinel',
      'sentinel_pattern_error',
      'start',
      'tool',
      'turn',
    ])
  })
})
