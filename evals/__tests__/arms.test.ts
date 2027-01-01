import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freezeBuild, frozenBuildHash, hashFolder } from '../freeze'
import { armArgs, checkPlan, type Plan, runPlan } from '../plan'
import type { RunFile } from '../results'

const CLI = join(import.meta.dir, '..', 'cli.ts')
const TEST_TIMEOUT_MS = 120_000
const GOOD_FIX = `export function paginate(items, page, size) {
  const used = Math.max(1, page)
  const start = (used - 1) * size
  return { items: items.slice(start, start + size), pages: Math.ceil(items.length / size), page: used }
}
`
const FAKE_AGENT = `
const { appendFileSync, readdirSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const home = process.env.CLAUDE_CONFIG_DIR
appendFileSync(process.env.SEEN_FILE, JSON.stringify({
  disallowed: value('--disallowedTools'),
  settings: value('--settings'),
  home: home ?? null,
  homeFiles: home ? readdirSync(home) : null,
  switchValue: process.env.CCZ_TEST_SWITCH ?? null,
}) + '\\n')
const say = line => console.log(JSON.stringify(line))
say({ type: 'system', subtype: 'init', model: 'fake-model' })
say({ type: 'assistant', message: { id: 'r1', content: [{ type: 'tool_use', id: 'c1', name: 'Agent' }] } })
writeFileSync('src/paginate.ts', ${JSON.stringify(GOOD_FIX)})
say({ type: 'result', is_error: false, result: 'Done', num_turns: 2, duration_api_ms: 4000, modelUsage: { a: { inputTokens: 1000, cacheReadInputTokens: 200, outputTokens: 50 }, b: { inputTokens: 30, outputTokens: 5 } } })
`

let folder = ''
let seenFile = ''

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ccz-arms-test-'))
  seenFile = join(folder, 'seen.jsonl')
  await mkdir(join(folder, 'dist'))
  await writeFile(join(folder, 'dist', 'cli.js'), FAKE_AGENT)
  await writeFile(join(folder, 'settings.json'), '{}')
})

afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }))

async function runCli(...args: string[]) {
  const child = Bun.spawn(['bun', CLI, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, SEEN_FILE: seenFile, CLAUDE_CONFIG_DIR: undefined },
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

async function seenRuns(): Promise<Record<string, unknown>[]> {
  const text = await readFile(seenFile, 'utf8')
  return text
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
}

async function readRun(label: string): Promise<RunFile> {
  return JSON.parse(await readFile(join(folder, `${label}.json`), 'utf8'))
}

test('a plan file is checked before anything runs', () => {
  expect(() => checkPlan({})).toThrow('needs a list "arms"')
  expect(() => checkPlan({ arms: [] })).toThrow('no arms')
  expect(() => checkPlan({ arms: [{ label: 'a b' }] })).toThrow('label')
  expect(() => checkPlan({ arms: [{ label: 'a', agents: 'none' }] })).toThrow(
    'agents must be',
  )
  expect(() =>
    checkPlan({ arms: [{ label: 'a', env: { 'A B': '1' } }] }),
  ).toThrow('env A B')
  expect(() => checkPlan({ arms: [{ label: 'a' }, { label: 'a' }] })).toThrow(
    'same label',
  )
})

test('an arm of a plan becomes the options of the runner', () => {
  const plan: Plan = {
    level: 'hard',
    repeat: 3,
    minutes: 20,
    out: 'results',
    arms: [
      { label: 'base' },
      {
        label: 'single',
        settings: 'model.json',
        agents: 'off',
        cleanHome: true,
        build: '.eval-builds/v1/dist/cli.js',
        env: { CCZ_X: '1' },
      },
    ],
  }
  const shared = ['--level', 'hard', '--repeat', '3', '--minutes', '20']
  expect(armArgs(plan, plan.arms[0]!)).toEqual([
    ...shared,
    ...['--label', 'base', '--out', 'results', '--resume', '--agents', 'on'],
  ])
  expect(armArgs(plan, plan.arms[1]!)).toEqual([
    ...shared,
    ...['--label', 'single', '--out', 'results', '--resume'],
    ...['--settings', 'model.json', '--ccz', '.eval-builds/v1/dist/cli.js'],
    ...['--agents', 'off', '--clean-home', '--env', 'CCZ_X=1'],
  ])
  const printed: string[] = []
  const ran: string[][] = []
  const code = runPlan(
    plan,
    args => {
      ran.push(args)
      return args.includes('single') ? 1 : 0
    },
    text => printed.push(text),
  )
  expect(code).toBe(1)
  expect(ran).toHaveLength(2)
  expect(printed.at(-1)).toContain('These arms did not finish: single')
})

test('a frozen build keeps its hash and a change to it is refused', async () => {
  const { cli, record } = freezeBuild('v1', 'dist', folder)
  expect(cli).toBe(join(folder, '.eval-builds', 'v1', 'dist', 'cli.js'))
  expect(record.hash).toBe(hashFolder(join(folder, 'dist')))
  expect(frozenBuildHash(cli)).toBe(record.hash)
  expect(frozenBuildHash(join(folder, 'dist', 'cli.js'))).toBe('')
  await writeFile(join(folder, '.eval-builds', 'v1', 'dist', 'chunk.js'), '1')
  expect(() => frozenBuildHash(cli)).toThrow('was changed after it was frozen')
  expect(() => freezeBuild('../x', 'dist', folder)).toThrow('label')
  expect(() => freezeBuild('v2', 'missing', folder)).toThrow('has no cli.js')
})

test(
  'a plan runs its arms with their own switches and compares them',
  async () => {
    const frozen = freezeBuild('plan', 'dist', folder)
    const planFile = join(folder, 'plan.json')
    await writeFile(
      planFile,
      JSON.stringify({
        only: 'fix-pagination',
        out: folder,
        arms: [
          {
            label: 'base',
            settings: join(folder, 'settings.json'),
            build: join(folder, 'dist', 'cli.js'),
          },
          {
            label: 'single',
            settings: join(folder, 'settings.json'),
            build: frozen.cli,
            agents: 'off',
            cleanHome: true,
            env: { CCZ_TEST_SWITCH: 'yes' },
          },
        ],
      }),
    )
    const { stdout, code } = await runCli('plan', planFile)
    expect(code).toBe(0)
    const [base, single] = await seenRuns()
    expect(base).toMatchObject({
      disallowed: null,
      home: null,
      switchValue: null,
    })
    expect(single).toMatchObject({
      disallowed: 'Agent,Workflow,Skill,TeamCreate,SendMessage',
      homeFiles: [],
      switchValue: 'yes',
      settings: join(folder, 'settings.json'),
    })
    expect(existsSync(String(single?.home))).toBe(false)
    const run = await readRun('single')
    expect(run.runSettings).toMatchObject({
      agents: 'off',
      cleanHome: 'on',
      env: 'CCZ_TEST_SWITCH=yes',
      buildHash: frozen.record.hash,
    })
    expect(run.results[0]).toMatchObject({
      passed: true,
      turns: 2,
      requests: 1,
      inputTokens: 1230,
      cachedTokens: 200,
      outputTokens: 55,
      apiSeconds: 4,
      agentCalls: 1,
    })
    expect(run.results[0]?.cpuBusyAtStart).toBeGreaterThanOrEqual(0)
    expect(stdout).toContain(
      '| base | on, used in 1 of 1 runs | 1 | 1 | 100.0% |',
    )
    expect(stdout).toContain('| single | off, used in 1 of 1 runs | 1 | 1 |')
    expect(stdout).toContain('| fix-pagination | 1/1,')

    const again = await runCli('plan', planFile)
    expect(again.stdout).toContain('1 of 1 runs are done')
    expect(await seenRuns()).toHaveLength(2)

    const mixed = await runCli(
      ...['run', '--ccz', frozen.cli, '--only', 'fix-pagination'],
      ...['--settings', join(folder, 'settings.json')],
      ...['--label', 'single', '--out', folder, '--resume', '--clean-home'],
      ...['--env', 'CCZ_TEST_SWITCH=yes'],
    )
    expect(mixed.code).not.toBe(0)
    expect(mixed.stderr).toContain('these are different: agents')
    const report = await runCli('report', join(folder, 'single.json'))
    expect(report.stdout).toContain(
      'clean home on; switches CCZ_TEST_SWITCH=yes',
    )
    const compare = await runCli(
      ...['compare', join(folder, 'base.json'), join(folder, 'single.json')],
    )
    expect(compare.stdout).toContain('| Arm | Helper agents |')
    expect((await runCli('run', '--agents', 'maybe')).stderr).toContain(
      '--agents must be on or off',
    )
    expect((await runCli('run', '--env', 'no value')).stderr).toContain(
      '--env must be NAME=VALUE',
    )
  },
  TEST_TIMEOUT_MS,
)
