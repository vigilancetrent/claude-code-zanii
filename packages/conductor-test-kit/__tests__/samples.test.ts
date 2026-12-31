import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EVENT_FIELDS, STATUS_BY_STOP_CODE } from '../src/contractTables.js'
import { findFinalMismatches, validateStream } from '../src/validateStream.js'

const SAMPLES_DIR = join(import.meta.dir, '..', 'samples')
const JOB = { jobId: 'q-123', attempt: 1 }

const samples = readdirSync(SAMPLES_DIR, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(({ name }) => {
    const directory = join(SAMPLES_DIR, name)
    const stdout = readFileSync(join(directory, 'stdout.jsonl'), 'utf8')
    const expected = JSON.parse(
      readFileSync(join(directory, 'expected.json'), 'utf8'),
    )
    return { name, directory, expected, report: validateStream(stdout, JOB) }
  })

describe('sample streams', () => {
  for (const { name, directory, expected, report } of samples) {
    test(`${name} matches its expected result`, () => {
      const { status, stop_code, intact, problems, final } = report
      expect({ status, stop_code, intact, problems }).toEqual({
        status: expected.status,
        stop_code: expected.stop_code,
        intact: expected.intact,
        problems: expected.problems,
      })
      expect(report.fieldProblems).toEqual([])
      if (expected.totals === null) expect(final).toBeNull()
      else expect(final).toMatchObject(expected.totals)
      if (intact) expect(findFinalMismatches(report)).toEqual([])
    })

    test(`${name} has a copy file only when the copy differs`, () => {
      const copyPath = join(directory, 'events-copy.jsonl')
      expect(existsSync(copyPath)).toBe(!expected.copy_matches_stdout)
    })
  }

  test('there is an intact sample for every stop code', () => {
    const covered = samples
      .filter(({ report }) => report.intact)
      .map(({ report }) => report.stop_code)
    expect(new Set(covered)).toEqual(new Set(Object.keys(STATUS_BY_STOP_CODE)))
  })

  test('every event type appears in a sample', () => {
    const seen = samples.flatMap(({ report }) =>
      report.events.map(event => event.type),
    )
    expect(new Set(seen)).toEqual(new Set(Object.keys(EVENT_FIELDS)))
  })

  test('a status that does not fit the stop code is noticed', () => {
    const stuck = samples.find(({ name }) => name === 'stuck')!.report
    const forged = { ...stuck, final: { ...stuck.final!, status: 'done' } }
    expect(findFinalMismatches(forged)).toEqual(['status'])
  })

  test('a field with the wrong type or an unknown name is noticed', () => {
    const path = join(SAMPLES_DIR, 'refused', 'stdout.jsonl')
    const changed = readFileSync(path, 'utf8')
      .replace('"turns":1', '"turns":"1"')
      .replace('"index":0', '"index":0,"extra":1')
    expect(validateStream(changed, JOB).fieldProblems).toEqual([
      'seq 3 turn: extra is not in the contract',
      'seq 4 final: turns is missing or wrong',
    ])
  })
})
