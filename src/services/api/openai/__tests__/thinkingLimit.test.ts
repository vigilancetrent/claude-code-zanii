import { describe, expect, test } from 'bun:test'
import {
  continueFromThinking,
  createThinkingLimit,
  createThinkingPause,
  DEFAULT_THINKING_LIMIT_CHARS,
  DEFAULT_THINKING_PAUSE_REQUESTS,
  resolveThinkingLimits,
  ThinkingTooLongError,
} from '../thinkingLimit.js'

const thinking = (text: string) => ({
  type: 'content_block_delta',
  delta: { type: 'thinking_delta', thinking: text },
})
const starts = (type: string) => ({
  type: 'content_block_start',
  content_block: { type },
})

describe('the thinking limit', () => {
  test('stops a reply that only thinks', () => {
    const check = createThinkingLimit(true, 10)
    check(starts('thinking'))
    check(thinking('12345'))
    expect(() => check(thinking('123456'))).toThrow(ThinkingTooLongError)
  })

  test('leaves a reply alone once an answer or a tool call has started', () => {
    const check = createThinkingLimit(true, 10)
    check(thinking('12345'))
    check(starts('tool_use'))
    expect(() => check(thinking('x'.repeat(50)))).not.toThrow()
  })

  test('does nothing for models that cannot turn thinking off', () => {
    const check = createThinkingLimit(false, 1)
    expect(() => check(thinking('123'))).not.toThrow()
  })
})

test('the latest thoughts are kept for the next try', () => {
  const check = createThinkingLimit(true, 10)
  try {
    check(thinking('first and last idea'))
  } catch (error) {
    const { notes } = error as ThinkingTooLongError
    expect(continueFromThinking(notes)).toContain('last idea')
  }
})

test('thinking pauses for a few replies and then comes back', () => {
  const pause = createThinkingPause()
  expect(pause.isActive()).toBe(false)
  pause.start()
  expect(Array.from({ length: 7 }, () => pause.isActive())).toEqual([
    true,
    true,
    true,
    true,
    true,
    true,
    false,
  ])
})

describe('thinking limits from the server profile', () => {
  test('default to 32,000 characters and 6 requests', () => {
    expect(resolveThinkingLimits()).toEqual({
      limitChars: 32_000,
      pauseRequests: 6,
    })
    expect(resolveThinkingLimits({})).toEqual({
      limitChars: DEFAULT_THINKING_LIMIT_CHARS,
      pauseRequests: DEFAULT_THINKING_PAUSE_REQUESTS,
    })
  })

  test('take the values the profile gives', () => {
    expect(
      resolveThinkingLimits({
        thinkingLimitChars: 120_000,
        thinkingPauseRequests: 2,
      }),
    ).toEqual({ limitChars: 120_000, pauseRequests: 2 })
  })

  test('a limit of 0 never stops thinking', () => {
    const check = createThinkingLimit(true, 0)
    expect(() =>
      check({
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: 'x'.repeat(100_000) },
      }),
    ).not.toThrow()
  })

  test('a pause of 0 requests leaves thinking on', () => {
    const pause = createThinkingPause()
    pause.start(0)
    expect(pause.isActive()).toBe(false)
    pause.start(2)
    expect([pause.isActive(), pause.isActive(), pause.isActive()]).toEqual([
      true,
      true,
      false,
    ])
  })
})
