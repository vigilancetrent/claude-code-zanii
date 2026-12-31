import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { validateStream } from '../../../packages/conductor-test-kit/src/validateStream.js'
import { conductorLineSchema } from '../eventSchema.js'

const SAMPLES_FOLDER = resolve(
  import.meta.dir,
  '../../../packages/conductor-test-kit/samples',
)
const JOB = { jobId: 'q-123', attempt: 1 }

const samples = readdirSync(SAMPLES_FOLDER, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(({ name }) => {
    const readSample = (file: string) =>
      readFileSync(join(SAMPLES_FOLDER, name, file), 'utf8')
    return {
      name,
      stdout: readSample('stdout.jsonl'),
      isIntact: JSON.parse(readSample('expected.json')).intact as boolean,
    }
  })

function followsSchema(stdout: string): boolean {
  return stdout
    .split('\n')
    .filter(line => line.includes('"type":"conductor"'))
    .every(line => {
      try {
        return conductorLineSchema.safeParse(JSON.parse(line)).success
      } catch {
        return false
      }
    })
}

describe('the samples of the Conductor test kit', () => {
  test.each(samples)('$name', ({ stdout, isIntact }) => {
    const isAccepted =
      followsSchema(stdout) && validateStream(stdout, JOB).intact
    expect(isAccepted).toBe(isIntact)
    if (isIntact) expect(followsSchema(stdout)).toBe(true)
  })
})
