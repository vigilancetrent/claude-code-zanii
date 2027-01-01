import { expect, test } from 'bun:test'
import { parseMetricsArgs } from '../../commands/metrics/metrics.js'
import { type HarnessEvent, parseHarnessEvents } from '../harnessEvents.js'
import { emptyMetrics, formatMetrics } from '../harnessMetrics.js'
import { countToolCalls, percentile, summarizeTurns } from '../harnessTurns.js'

const turn = (
  model: string,
  wallMs: number,
  more: Record<string, unknown> = {},
): HarnessEvent =>
  ({
    at: '2026-12-20T10:00:00Z',
    session: 's',
    event: 'turn',
    detail: '',
    turn: { model, wallMs, toolCalls: 0, toolFailures: 0, ...more },
  }) as HarnessEvent

test('median and 90th percentile use the nearest rank', () => {
  const values = [50, 10, 40, 20, 30, 100, 90, 80, 70, 60]
  expect(percentile(values, 0.5)).toBe(50)
  expect(percentile(values, 0.9)).toBe(90)
  expect(percentile([7], 0.9)).toBe(7)
  expect(percentile([1, 2], 0.5)).toBe(1)
  expect(percentile([], 0.5)).toBe(0)
})

test('turns are grouped by model with failure rate and verdict shares', () => {
  const stats = summarizeTurns([
    turn('m1', 1000, {
      apiMs: 500,
      toolCalls: 4,
      toolFailures: 1,
      verdict: 'checked',
    }),
    turn('m1', 3000, { apiMs: 2500, toolCalls: 6, verdict: 'failed' }),
    turn('m1', 2000, { verdict: 'unchecked' }),
    turn('m1', 9000),
    turn('m2', 500),
    { at: 'x', session: 's', event: 'repeat_stop', detail: '' },
  ])
  expect(stats.m1).toEqual({
    turns: 4,
    medianMs: 2000,
    p90Ms: 9000,
    modelWaitShare: 0.75,
    toolCalls: 10,
    toolFailures: 1,
    checked: 1,
    failed: 1,
    unchecked: 1,
    noVerdict: 1,
  })
  expect(stats.m2).toMatchObject({ turns: 1, modelWaitShare: null })
  expect(summarizeTurns([])).toEqual({})
})

test('old and damaged records are read without the new fields', () => {
  const events = parseHarnessEvents(
    [
      '{"at":"2026-12-20T00:00:00Z","session":"s","event":"repeat_stop","detail":""}',
      '{"at":"2026-12-20T00:00:00Z","session":"s","event":"turn","detail":""}',
      '{"at":"2026-12-20T00:00:00Z","session":"s","event":"turn","detail":"","turn":{"wallMs":"soon"}}',
      '{"at":"2026-12-20T00:00:00Z","session":"s","event":"turn","detail":"","turn":{"model":"m1","wallMs":1200}}',
    ].join('\n'),
    0,
  )
  const stats = summarizeTurns(events)
  expect(stats.unknown).toMatchObject({ turns: 1, medianMs: 0, noVerdict: 1 })
  expect(stats.m1).toMatchObject({
    turns: 1,
    medianMs: 1200,
    toolCalls: 0,
    modelWaitShare: null,
  })
})

test('tool calls and failed results of a turn are counted', () => {
  expect(
    countToolCalls([
      { type: 'user', message: { content: 'please' } },
      {
        type: 'assistant',
        message: { content: [{ type: 'text' }, { type: 'tool_use' }] },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', is_error: true }] },
      },
      { type: 'assistant', message: { content: [{ type: 'tool_use' }] } },
      { type: 'user', message: { content: [{ type: 'tool_result' }] } },
      { type: 'system' },
    ]),
  ).toEqual({ toolCalls: 2, toolFailures: 1 })
})

test('the report keeps its old form and adds the turn table only with data', () => {
  const metrics = emptyMetrics()
  const before = formatMetrics(metrics, 7)
  expect(before).not.toContain('Turns of interactive sessions')
  metrics.turns = summarizeTurns([
    turn('m1', 1500, { toolCalls: 2, toolFailures: 1, verdict: 'checked' }),
  ])
  const after = formatMetrics(metrics, 7)
  expect(after.startsWith(before)).toBe(true)
  expect(after).toMatch(
    /m1\s+1\s+1\.5s\s+1\.5s\s+-\s+50%\s+100%\s+0%\s+0%\s+0%/,
  )
})

test('the slash command reads days and all', () => {
  expect(parseMetricsArgs('')).toEqual({ days: 7, all: false })
  expect(parseMetricsArgs('30 all')).toEqual({ days: 30, all: true })
  expect(parseMetricsArgs('0')).toBeNull()
  expect(parseMetricsArgs('soon')).toBeNull()
  expect(parseMetricsArgs('1 2')).toBeNull()
})
