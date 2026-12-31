import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareRuns } from '../compare'
import { reportRun, wilsonRange } from '../report'
import type { RunFile } from '../results'

const RUNNER = join(import.meta.dir, '..', 'run.ts')
const TEST_TIMEOUT_MS = 120_000
const GOOD_FIX = `export function paginate(items, page, size) {
  const used = Math.max(1, page)
  const start = (used - 1) * size
  return { items: items.slice(start, start + size), pages: Math.ceil(items.length / size), page: used }
}
`
const FAKE_AGENT = `
const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const settings = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--settings') + 1], 'utf8'))
const say = value => console.log(JSON.stringify(value))
const count = existsSync(settings.counter) ? Number(readFileSync(settings.counter, 'utf8')) : 0
writeFileSync(settings.counter, String(count + 1))
const mode = settings.modes[count % settings.modes.length]
const usage = { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 }
if (mode === 'refuse') { console.error('Error: bad settings'); process.exit(1) }
say({ type: 'system', subtype: 'init', model: 'fake-model' })
if (mode !== 'wrong') writeFileSync('src/paginate.ts', ${JSON.stringify(GOOD_FIX)})
if (mode === 'hang') setInterval(() => {}, 1000)
else if (mode === 'crash') { console.error('segfault'); process.exit(3) }
else if (mode === 'error') { say({ type: 'result', is_error: true, result: 'API Error: 500', num_turns: 2, usage }); process.exit(1) }
else if (mode === 'offline') { say({ type: 'result', is_error: true, result: 'Connection refused', usage: { output_tokens: 0 } }); process.exit(1) }
else say({ type: 'result', is_error: false, result: mode === 'empty' ? '' : 'Done', num_turns: 3, usage })
`

let folder = ''

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ccz-runner-test-'))
  await writeFile(join(folder, 'agent.cjs'), FAKE_AGENT)
})

afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }))

async function writeSettings(label: string, modes: string[]): Promise<void> {
  await writeFile(
    join(folder, `${label}-settings.json`),
    JSON.stringify({ modes, counter: join(folder, `${label}-count.txt`) }),
  )
}

async function runBenchmark(label: string, ...more: string[]) {
  const child = Bun.spawn(
    [
      'bun',
      RUNNER,
      ...['--ccz', join(folder, 'agent.cjs')],
      ...['--settings', join(folder, `${label}-settings.json`)],
      ...['--only', 'fix-pagination', '--label', label, '--out', folder],
      ...more,
    ],
    { stdout: 'pipe', stderr: 'pipe' },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

async function readRun(label: string): Promise<RunFile> {
  return JSON.parse(await readFile(join(folder, `${label}.json`), 'utf8'))
}

test(
  'every kind of failure is counted, also when the hidden check passes',
  async () => {
    await writeSettings('kinds', [
      'good',
      'wrong',
      'crash',
      'error',
      'empty',
      'refuse',
      'offline',
      'hang',
    ])
    const { stdout, code } = await runBenchmark(
      'kinds',
      ...['--repeat', '8', '--minutes', '0.05'],
    )
    const run = await readRun('kinds')
    expect(code).toBe(0)
    expect(run.results.map(result => result.outcome)).toEqual([
      'passed',
      'wrong answer',
      'crash',
      'model error',
      'empty answer',
      'not started',
      'not started',
      'timeout',
    ])
    expect(run).toMatchObject({
      passed: 1,
      total: 8,
      complete: true,
      model: 'fake-model',
      inputTokens: 60,
      outputTokens: 28,
    })
    expect(run.results[4]).toMatchObject({ passed: false, checkPassed: true })
    expect(run.results[5]?.reason).toContain('Error: bad settings')
    expect(run.results[7]?.timedOut).toBe(true)
    expect(stdout).toContain('WARNING: 2 runs could not start')
    expect(stdout).toContain('| fix-pagination | 1/8 |')
  },
  TEST_TIMEOUT_MS,
)

test(
  'a stopped run goes on where it was and keeps its failures',
  async () => {
    await writeSettings('stopped', ['wrong', 'good', 'good'])
    await runBenchmark('stopped', '--repeat', '1')
    const { stdout } = await runBenchmark(
      'stopped',
      ...['--repeat', '3', '--resume'],
    )
    const run = await readRun('stopped')
    expect(stdout).toContain('1 of 3 runs are done')
    expect(run.results.map(({ run, passed }) => [run, passed])).toEqual([
      [1, false],
      [2, true],
      [3, true],
    ])
    expect(await readFile(join(folder, 'stopped-count.txt'), 'utf8')).toBe('3')
  },
  TEST_TIMEOUT_MS,
)

test(
  'resume refuses other settings and a new run keeps the old file',
  async () => {
    await writeSettings('other', ['good'])
    await runBenchmark('other')
    const refused = await runBenchmark('other', '--resume', '--effort', 'high')
    expect(refused.code).not.toBe(0)
    expect(refused.stderr).toContain('these are different: effort')
    await runBenchmark('other')
    expect((await readRun('other.previous')).results).toHaveLength(1)
  },
  TEST_TIMEOUT_MS,
)

test('the range is the Wilson range', () => {
  const { low, high } = wilsonRange(45, 90)
  expect(low).toBeCloseTo(0.3989, 3)
  expect(high).toBeCloseTo(0.6011, 3)
  expect(wilsonRange(0, 10).low).toBe(0)
  expect(wilsonRange(0, 10).high).toBeCloseTo(0.2775, 3)
  expect(wilsonRange(10, 10).high).toBeCloseTo(1, 9)
})

test('a partial or old result file is reported honestly', () => {
  const old: RunFile = {
    label: 'old',
    passed: 2,
    total: 3,
    seconds: 100,
    turns: 5,
    outputTokens: 10,
    results: [
      {
        id: 'a',
        run: 1,
        passed: true,
        seconds: 60,
        turns: 5,
        outputTokens: 10,
        timedOut: false,
        reason: '',
      },
      {
        id: 'a',
        run: 2,
        passed: true,
        seconds: 40,
        turns: 0,
        outputTokens: 0,
        timedOut: true,
        reason: 'no | report',
      },
    ],
  }
  const text = reportRun(old)
  expect(text).toContain('NOT COMPLETE: 2 of 3 runs')
  expect(text).toContain('| 2 | 1 | 50.0% |')
  expect(text).toContain('unknown for 1 runs')
  expect(text).toContain('| a | 2 | timeout | no \\| report |')
  expect(compareRuns([old, old])).toContain('| a | 1/2, 60s | 1/2, 60s |')
})
