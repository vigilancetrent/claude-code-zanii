import { expect, test } from 'bun:test'
import { parseHarnessEvents } from '../harnessEvents.js'
import {
  addTranscript,
  emptyMetrics,
  formatMetrics,
} from '../harnessMetrics.js'

const reply = (id: string, content: unknown[], usage = {}) => ({
  type: 'assistant',
  timestamp: '2026-12-20T10:00:00Z',
  message: { id, model: 'm1', usage, content },
})
const call = (id: string, name: string) => ({ type: 'tool_use', id, name })
const result = (id: string, content: string, is_error = false) => ({
  type: 'user',
  timestamp: '2026-12-20T10:00:01Z',
  message: {
    content: [{ type: 'tool_result', tool_use_id: id, content, is_error }],
  },
})

test('replies, tokens and tool results are counted once', () => {
  const metrics = emptyMetrics()
  const usage = {
    input_tokens: 10,
    cache_read_input_tokens: 90,
    output_tokens: 5,
  }
  addTranscript(metrics, [
    { type: 'user', message: { content: 'do it' } },
    reply('r1', [{ type: 'thinking', thinking: 'abcd' }], {
      ...usage,
      output_tokens: 1,
    }),
    reply(
      'r1',
      [call('1', 'Bash'), call('2', 'Bash'), call('3', 'Edit')],
      usage,
    ),
    result('1', 'This command requires approval', true),
    result('2', 'Exit code 1', true),
    result('3', 'ok'),
    { type: 'system', subtype: 'compact_boundary' },
  ])
  expect(metrics.models.m1).toEqual({
    requests: 1,
    inputTokens: 100,
    cachedTokens: 90,
    outputTokens: 5,
    thinkingChars: 4,
    toolCalls: 3,
    toolErrors: 2,
  })
  expect(metrics.tools.Bash).toEqual({ calls: 2, errors: 1, refused: 1 })
  expect(metrics).toMatchObject({ userTurns: 1, compactions: 1 })
  const text = formatMetrics(metrics, 7)
  expect(text).toContain('90%')
  expect(text).toContain('No harness events')
})

test('old rows and broken event lines are skipped', () => {
  const metrics = emptyMetrics()
  addTranscript(metrics, [reply('r', [])], Date.parse('2026-12-21T00:00:00Z'))
  expect(metrics.models).toEqual({})
  expect(
    parseHarnessEvents(
      '{"at":"2026-12-20T00:00:00Z","event":"repeat_stop"}\nbroken\n{"at":"2020-01-01T00:00:00Z","event":"x"}',
      Date.parse('2026-12-01T00:00:00Z'),
    ).map(event => event.event),
  ).toEqual(['repeat_stop'])
})
