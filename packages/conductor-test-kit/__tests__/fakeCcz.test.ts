import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateStream } from '../src/validateStream.js'

const KIT_DIR = join(import.meta.dir, '..')
const FAKE_CCZ = join(KIT_DIR, 'bin', 'fake-ccz.mjs')
const SAMPLES_DIR = join(KIT_DIR, 'samples')
const CONDUCTOR_ARGS = [
  '--managed',
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  'do the work',
]
const CONFIG_EXIT_CODE = 78

let workDir = ''

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'kit-ccz-'))
})

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true })
})

function writeJob(changes: Record<string, unknown> = {}): string {
  const path = join(workDir, 'job.json')
  const job = {
    version: 2,
    job_id: 'job-from-test',
    attempt: 3,
    events_path: join(workDir, 'state', 'events.jsonl'),
    state_dir: join(workDir, 'state'),
    handover_out: join(workDir, 'state', 'handover.json'),
    ...changes,
  }
  writeFileSync(path, JSON.stringify(job))
  return path
}

function runFakeCcz(env: Record<string, string>, args = CONDUCTOR_ARGS) {
  const result = Bun.spawnSync(['node', FAKE_CCZ, ...args], {
    env: { ...process.env, ...env },
  })
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function runSample(sample: string) {
  return runFakeCcz({
    CCZ_CONDUCTOR: '1',
    CCZ_CONDUCTOR_JOB: writeJob(),
    KIT_SAMPLE: sample,
  })
}

const sampleNames = readdirSync(SAMPLES_DIR, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)

describe('fake ccz', () => {
  for (const sample of sampleNames) {
    test(`replays ${sample} under the job of the job file`, () => {
      const expected = JSON.parse(
        readFileSync(join(SAMPLES_DIR, sample, 'expected.json'), 'utf8'),
      )
      const result = runSample(sample)
      const report = validateStream(result.stdout, {
        jobId: 'job-from-test',
        attempt: 3,
      })
      expect(report.problems).toEqual(expected.problems)
      expect(report.status).toBe(expected.status)
      if (expected.ends === 'exit')
        expect(result.exitCode).toBe(expected.exit_code)
      else expect(result.exitCode).not.toBe(0)
      const copy = readFileSync(join(workDir, 'state', 'events.jsonl'), 'utf8')
      const stdoutEvents = report.events.map(event => JSON.stringify(event))
      const copyMatches = copy.trimEnd() === stdoutEvents.join('\n')
      expect(copyMatches).toBe(expected.copy_matches_stdout)
    })
  }

  test('writes a handover only when the run did not finish', () => {
    const handoverPath = join(workDir, 'state', 'handover.json')
    runSample('finished')
    expect(existsSync(handoverPath)).toBe(false)
    runSample('stuck')
    const handover = JSON.parse(readFileSync(handoverPath, 'utf8'))
    expect(handover).toMatchObject({
      job_id: 'job-from-test',
      attempt: 3,
      stop_code: 'stuck',
    })
    expect(handover.tried).toHaveLength(3)
  })

  test('exits 78 with one line for a bad start', () => {
    const env = { CCZ_CONDUCTOR: '1', CCZ_CONDUCTOR_JOB: writeJob() }
    const badStarts = [
      runFakeCcz({ CCZ_CONDUCTOR: '0', CCZ_CONDUCTOR_JOB: writeJob() }),
      runFakeCcz({ ...env, CCZ_CONDUCTOR_JOB: join(workDir, 'absent.json') }),
      runFakeCcz(env, ['-p', '--output-format', 'json', '--verbose', 'work']),
      runFakeCcz({ ...env, CCZ_CONDUCTOR_JOB: writeJob({ version: 1 }) }),
      runFakeCcz({ ...env, CCZ_CONDUCTOR_JOB: writeJob({ state_dir: null }) }),
      runFakeCcz({ ...env, CCZ_CONDUCTOR_JOB: writeJob({ limits: 'many' }) }),
    ]
    for (const result of badStarts) {
      expect(result.exitCode).toBe(CONFIG_EXIT_CODE)
      expect(result.stdout).toBe('')
      expect(result.stderr.trimEnd().split('\n')).toHaveLength(1)
    }
  })

  test('lists its abilities without a job file', () => {
    const result = runFakeCcz({}, ['capabilities', '--json', '--offline'])
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout).contract_versions).toEqual([2])
  })
})
