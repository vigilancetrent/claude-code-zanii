import { describe, expect, test } from 'bun:test'
import {
  findFinalMismatches,
  validateStream,
} from '../../packages/conductor-test-kit/src/validateStream.ts'
import {
  type ConductorRun,
  type KitReply,
  MODEL,
  runCli,
} from './conductorHarness.ts'

const JOB = { jobId: 'job-1', attempt: 3 }
const FREE_MODEL = {
  [MODEL]: {
    input_micros_per_million: 0,
    output_micros_per_million: 0,
    cache_read_micros_per_million: 0,
    cache_write_micros_per_million: 0,
  },
}
const DONE: KitReply = {
  repeat: true,
  text: 'Done.',
  usage: { prompt_tokens: 300, completion_tokens: 7, cached_tokens: 100 },
}

function firstMainReply(reply: KitReply): KitReply {
  return { when: { has_tools: true, last_role: 'user' }, ...reply }
}

function helperCall(number: number) {
  return {
    name: 'Agent',
    arguments: {
      description: `Helper ${number}`,
      prompt: `HELPER_TASK ${number}: say hello.`,
      subagent_type: 'general-purpose',
    },
  }
}

function expectIntact(run: ConductorRun): void {
  const stream = validateStream(run.stdout, JOB)
  expect(stream.problems).toEqual([])
  expect(run.copiedEvents).toEqual(run.events)
  expect(run.events.filter(event => event.type === 'final')).toHaveLength(1)
  expect(run.final.type).toBe('final')
  const allowedMismatches = ['handover_written']
  expect(
    findFinalMismatches(stream).filter(
      name => !allowedMismatches.includes(name),
    ),
  ).toEqual([])
}

function expectServerTotals(run: ConductorRun): void {
  expect(run.final).toMatchObject({
    requests: run.report.requests,
    input_tokens: run.report.tokens.input,
    output_tokens: run.report.tokens.output,
    cache_read_tokens: run.report.tokens.cache_read,
    tokens_status: 'known',
  })
}

function purposesOf(run: ConductorRun): unknown[] {
  return run.requests.map(request => request.purpose)
}

describe('a Conductor job with the built ccz', () => {
  test('counts three parallel helpers exactly as the server does', async () => {
    const run = await runCli({
      job: { pricing: FREE_MODEL },
      replies: [
        {
          when: { last_user_contains: 'HELPER_TASK' },
          repeat: true,
          text: 'hi',
        },
        firstMainReply({
          tool_calls: [helperCall(1), helperCall(2), helperCall(3)],
          usage: { prompt_tokens: 1_200, completion_tokens: 60 },
        }),
        DONE,
      ],
    })
    expectIntact(run)
    expectServerTotals(run)
    const helpers = run.requests.filter(({ purpose }) => purpose === 'helper')
    expect(new Set(helpers.map(({ agent }) => agent)).size).toBe(3)
    expect(run.final).toMatchObject({
      status: 'done',
      stop_code: 'finished',
      cost_micros: 0,
      cost_status: 'known',
    })
    expect(run.exitCode).toBe(0)
  })

  test('counts a compaction', async () => {
    const run = await runCli({
      replies: [
        firstMainReply({
          tool_calls: [{ name: 'Bash', arguments: { command: 'echo hi' } }],
          usage: { prompt_tokens: 190_000, completion_tokens: 10 },
        }),
        DONE,
      ],
    })
    expectIntact(run)
    expectServerTotals(run)
    expect(purposesOf(run)).toContain('summary')
    expect(run.exitCode).toBe(0)
  })

  test('counts the safety check of a command', async () => {
    const run = await runCli({
      args: ['--permission-mode', 'auto'],
      replies: [
        firstMainReply({
          tool_calls: [{ name: 'Bash', arguments: { command: 'node -e "1"' } }],
        }),
        DONE,
      ],
    })
    expectIntact(run)
    expectServerTotals(run)
    expect(purposesOf(run)).toContain('safety')
    expect(run.exitCode).toBe(0)
  })

  test('missing usage is unknown, never zero', async () => {
    const run = await runCli({
      job: { pricing: FREE_MODEL },
      replies: [{ repeat: true, text: 'Done.', usage: null }],
    })
    expectIntact(run)
    expect(run.final).toMatchObject({
      stop_code: 'finished',
      input_tokens: null,
      output_tokens: null,
      tokens_status: 'unknown',
      cost_micros: null,
      cost_status: 'unknown',
    })
    expect(run.exitCode).toBe(0)
  })

  test('another model name in the answer is flagged', async () => {
    const run = await runCli({
      replies: [{ ...DONE, answer_model: 'other-model' }],
    })
    expectIntact(run)
    expect(run.requests[0]).toMatchObject({
      model_asked: MODEL,
      model_answered: 'other-model',
      model_differs: true,
    })
  })

  test('three parallel helpers stop at the token limit', async () => {
    const limit = 260_000
    const run = await runCli({
      job: { limits: { max_total_tokens: limit } },
      replies: [
        {
          when: { last_user_contains: 'HELPER_TASK' },
          repeat: true,
          tool_calls: [{ name: 'Bash', arguments: { command: 'echo more' } }],
          usage: { prompt_tokens: 20_000, completion_tokens: 500 },
          first_byte_delay_ms: 200,
        },
        firstMainReply({
          tool_calls: [helperCall(1), helperCall(2), helperCall(3)],
          usage: { prompt_tokens: 20_000, completion_tokens: 60 },
        }),
        DONE,
      ],
    })
    expectIntact(run)
    expectServerTotals(run)
    expect(run.final).toMatchObject({
      status: 'failed',
      stop_code: 'out_of_budget',
      limit_overrun_tokens: 0,
    })
    expect(run.report.tokens.total).toBeLessThanOrEqual(limit)
    expect(run.exitCode).toBe(1)
  }, 60_000)

  test.each([
    ['a server that fails', [{ repeat: true, status: 500 }], 'bad_response'],
    [
      'a server that never answers in time',
      [{ ...DONE, first_byte_delay_ms: 60_000 }],
      'timeout',
    ],
    [
      'a missing model',
      [{ repeat: true, status: 404, text: 'model not found' }],
      'model_not_found',
    ],
    ['a broken answer', [{ repeat: true, broken_json: true }], 'bad_response'],
  ] as [
    string,
    KitReply[],
    string,
  ][])('%s is model_down', async (_name, replies, errorKind) => {
    const run = await runCli({ env: { API_TIMEOUT_MS: '2000' }, replies })
    expectIntact(run)
    expect(run.final).toMatchObject({
      status: 'failed',
      stop_code: 'model_down',
      tokens_status: 'unknown',
    })
    expect(run.requests.at(-1)).toMatchObject({
      ok: false,
      error_kind: errorKind,
    })
    expect(run.exitCode).toBe(1)
  })

  test('a refusal is refused although the server answered', async () => {
    const run = await runCli({
      replies: [{ ...DONE, text: 'No.', finish_reason: 'content_filter' }],
    })
    expectIntact(run)
    expect(run.requests[0]).toMatchObject({ ok: true, error_kind: null })
    expect(run.final).toMatchObject({ status: 'failed', stop_code: 'refused' })
    expect(run.exitCode).toBe(1)
  })

  test('a cut-off answer and its retry are two requests', async () => {
    const run = await runCli({
      replies: [{ cut_off: true, text: 'half of an answer' }, DONE],
    })
    expectIntact(run)
    expect(run.requests[0]).toMatchObject({
      ok: false,
      error_kind: 'cut_off',
      output_tokens: null,
    })
    expect(run.requests[1]).toMatchObject({ purpose: 'main', ok: true })
    expect(run.final).toMatchObject({
      stop_code: 'finished',
      requests: run.report.requests,
      tokens_status: 'partial',
    })
  })

  test('a blocked call gives one tool event and one blocked count', async () => {
    const run = await runCli({
      job: { grant: { mode: 'enforce', gated: ['push'] } },
      replies: [
        firstMainReply({
          tool_calls: [
            { name: 'Bash', arguments: { command: 'git push origin main' } },
          ],
        }),
        DONE,
      ],
    })
    expectIntact(run)
    expect(run.final).toMatchObject({
      blocked: 1,
      tool_calls: 1,
      tool_errors: 1,
    })
  })
})

describe('starting', () => {
  test('another output format is refused with exit code 78', async () => {
    const run = await runCli({
      args: ['--output-format', 'text'],
      replies: [DONE],
    })
    expect(run.exitCode).toBe(78)
    expect(run.stderr.trim().split('\n')).toHaveLength(1)
    expect(run.stdout).toBe('')
    expect(run.report.requests).toBe(0)
  })

  test('a version 1 job file is refused with exit code 78', async () => {
    const run = await runCli({ job: { version: 1 }, replies: [DONE] })
    expect(run.exitCode).toBe(78)
    expect(run.stdout).toBe('')
  })

  test('without the switch the stream has no conductor line', async () => {
    const run = await runCli({ job: null, replies: [DONE] })
    expect(run.events).toEqual([])
    expect(run.lines.map(line => line.type)).toEqual([
      'system',
      'assistant',
      'result',
    ])
  })
})
