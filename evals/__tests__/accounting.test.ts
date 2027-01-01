import { expect, test } from 'bun:test'
import { busyShare } from '../machine'
import { createStreamClock, modelWaitMs, readReport } from '../outcome'
import { machineMayHaveBeenBusy, reportRun, summaryTable } from '../report'
import {
  changedSettings,
  type Result,
  type RunFile,
  type RunSettings,
} from '../results'

const line = (value: unknown) => JSON.stringify(value)
const reply = (id: string, usage: Record<string, number>, tool?: string) =>
  line({
    type: 'assistant',
    message: {
      id,
      usage,
      content: tool
        ? [{ type: 'tool_use', id: `${id}-call`, name: tool }]
        : [{ type: 'text', text: 'ok' }],
    },
  })

const SETTINGS: RunSettings = {
  ccz: 'cli.js',
  cczHash: 'a',
  settings: '',
  settingsHash: '',
  model: 'm',
  effort: '',
  minutes: '6',
  notes: '',
  notesHash: '',
  tasksHash: 't',
  agents: 'on',
  cleanHome: 'off',
  env: '',
  buildHash: '',
}

const result = (more: Partial<Result>): Result => ({
  id: 'a',
  run: 1,
  passed: false,
  seconds: 600,
  turns: 1,
  outputTokens: 0,
  timedOut: false,
  reason: '',
  ...more,
})

test('tokens are the totals of all requests and all models', () => {
  const report = readReport(
    [
      line({ type: 'system', subtype: 'init', model: 'big' }),
      reply('r1', { input_tokens: 100, output_tokens: 10 }, 'Agent'),
      reply('r1', { input_tokens: 100, output_tokens: 10 }),
      reply('r2', { input_tokens: 200, output_tokens: 20 }),
      line({
        type: 'result',
        result: 'Done',
        num_turns: 7,
        duration_api_ms: 90_400,
        usage: { input_tokens: 61_000, output_tokens: 40 },
        modelUsage: {
          big: {
            inputTokens: 500_000,
            cacheReadInputTokens: 300_000,
            cacheCreationInputTokens: 1000,
            outputTokens: 9000,
          },
          small: { inputTokens: 2000, outputTokens: 500 },
        },
      }),
    ].join('\n'),
  )
  expect(report).toMatchObject({
    finished: true,
    turns: 7,
    requests: 2,
    agentCalls: 1,
    inputTokens: 803_000,
    cachedTokens: 300_000,
    outputTokens: 9500,
    apiSeconds: 90,
  })
})

test('a result line of an older ccz and a run without a result line are still read', () => {
  const old = readReport(
    line({
      type: 'result',
      result: 'Done',
      usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 },
    }),
  )
  expect(old).toMatchObject({
    inputTokens: 15,
    cachedTokens: 5,
    outputTokens: 7,
    requests: 0,
    agentCalls: 0,
  })
  expect(old.apiSeconds).toBeUndefined()
  const stopped = readReport(
    [
      reply('r1', { input_tokens: 100, output_tokens: 1 }),
      reply('r1', { input_tokens: 100, output_tokens: 10 }),
      reply('r2', {
        input_tokens: 200,
        cache_read_input_tokens: 50,
        output_tokens: 20,
      }),
      'not json',
    ].join('\n'),
  )
  expect(stopped).toMatchObject({
    finished: false,
    requests: 2,
    inputTokens: 350,
    cachedTokens: 50,
    outputTokens: 30,
  })
  expect(readReport('')).toMatchObject({ started: false, inputTokens: 0 })
})

test('the time waiting on the model is read from the stream', () => {
  let now = 0
  const clock = createStreamClock(() => now)
  const say = (atMs: number, text: string) => {
    now = atMs
    clock.take(text)
  }
  say(1000, `${line({ type: 'system' })}\n{"type":"assis`)
  say(5000, 'tant"}\n')
  say(9000, `${line({ type: 'user' })}\nnoise\n`)
  say(12_000, `${line({ type: 'assistant' })}\n`)
  expect(clock.stamps.map(stamp => stamp.type)).toEqual([
    'system',
    'assistant',
    'user',
    'assistant',
  ])
  expect(modelWaitMs(clock.stamps, 0, 20_000)).toBe(7000)
  expect(modelWaitMs(clock.stamps.slice(0, 3), 0, 20_000)).toBe(15_000)
  expect(modelWaitMs([], 0, 20_000)).toBe(0)
})

test('a timeout with little model time is flagged as a busy machine', () => {
  const busy = result({
    timedOut: true,
    outcome: 'timeout',
    modelWaitSeconds: 100,
  })
  const slowModel = result({
    timedOut: true,
    outcome: 'timeout',
    modelWaitSeconds: 500,
  })
  expect(machineMayHaveBeenBusy(busy)).toBe(true)
  expect(machineMayHaveBeenBusy(slowModel)).toBe(false)
  expect(machineMayHaveBeenBusy({ ...busy, apiSeconds: 550 })).toBe(false)
  expect(machineMayHaveBeenBusy(result({ timedOut: true }))).toBe(false)
  expect(machineMayHaveBeenBusy(result({ modelWaitSeconds: 1 }))).toBe(false)
  const text = reportRun({
    label: 'arm',
    passed: 0,
    total: 2,
    seconds: 1200,
    turns: 2,
    outputTokens: 0,
    results: [busy, { ...slowModel, run: 2 }],
  })
  expect(text).toContain(
    'WARNING: 1 runs timed out while ccz spent less than half',
  )
  expect(text).toContain('| a | 1 | timeout, machine may have been busy |')
  expect(text).toContain('| a | 2 | timeout |')
  expect(text).toContain('| no passes | no passes |')
})

test('the report shows tokens and minutes for each pass', () => {
  const run: RunFile = {
    label: 'arm',
    runSettings: { ...SETTINGS, agents: 'off', env: 'CCZ_X=1' },
    passed: 2,
    total: 4,
    seconds: 720,
    turns: 4,
    outputTokens: 3000,
    results: [1, 2, 3, 4].map(run =>
      result({
        run,
        passed: run <= 2,
        seconds: 180,
        inputTokens: 50_000,
        cachedTokens: 10_000,
        outputTokens: 750,
        tokensKnown: true,
        agentCalls: run === 4 ? 2 : 0,
      }),
    ),
  }
  const text = reportRun(run)
  expect(text).toContain('| 100,000 in, 1,500 out | 6.0 |')
  expect(text).toContain('200000 in (40000 cached), 3000 out')
  expect(text).toContain(
    'Settings: helper agents off, used in 1 of 4 runs; clean home off; switches CCZ_X=1; build not frozen',
  )
  expect(
    summaryTable([run, { ...run, label: 'old', runSettings: undefined }]),
  ).toContain(
    '| old | not recorded | 4 | 2 | 50.0% | 15.0% to 85.0% | 100,000 in, 1,500 out | 6.0 |',
  )
})

test('resume accepts a file of an older runner with the defaults and refuses a mix', () => {
  const { agents, cleanHome, env, buildHash, ...older } = SETTINGS
  expect(changedSettings(older as RunSettings, SETTINGS)).toEqual([])
  expect(
    changedSettings(older as RunSettings, { ...SETTINGS, agents: 'off' }),
  ).toEqual(['agents'])
  expect(
    changedSettings(SETTINGS, { ...SETTINGS, cleanHome: 'on', env: 'A=1' }),
  ).toEqual(['cleanHome', 'env'])
  expect(agents + cleanHome + env + buildHash).toBe('onoff')
})

test('the busy share of the processors is between 0 and 1', () => {
  expect(busyShare({ idle: 100, total: 200 }, { idle: 150, total: 400 })).toBe(
    0.75,
  )
  expect(busyShare({ idle: 0, total: 0 }, { idle: 100, total: 100 })).toBe(0)
  expect(
    busyShare({ idle: 5, total: 10 }, { idle: 5, total: 10 }),
  ).toBeUndefined()
})
