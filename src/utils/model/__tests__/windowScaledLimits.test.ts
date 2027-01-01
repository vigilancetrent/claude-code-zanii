import { describe, expect, test } from 'bun:test'
import {
  CHARS_PER_TOKEN,
  knownOpenAIContextWindow,
  limitForWindow,
  MIN_SINGLE_RESULT_TOKENS,
  windowLimitNote,
} from '../windowScaledLimits.js'

describe('limitForWindow', () => {
  test('an unknown window keeps the fixed limit', () => {
    expect(limitForWindow(50_000, undefined, CHARS_PER_TOKEN)).toBe(50_000)
    expect(limitForWindow(25_000, 0)).toBe(25_000)
    expect(limitForWindow(25_000, Number.NaN)).toBe(25_000)
  })

  test('a 200,000 window or larger changes nothing', () => {
    expect(limitForWindow(50_000, 200_000, CHARS_PER_TOKEN)).toBe(50_000)
    expect(limitForWindow(25_000, 200_000)).toBe(25_000)
    expect(limitForWindow(25_000, 1_000_000)).toBe(25_000)
  })

  test('a 32,000 window gets one eighth of it', () => {
    expect(limitForWindow(25_000, 32_000)).toBe(4_000)
    expect(limitForWindow(50_000, 32_000, CHARS_PER_TOKEN)).toBe(16_000)
  })

  test('a tiny window still gets a usable result', () => {
    expect(limitForWindow(25_000, 2_048)).toBe(MIN_SINGLE_RESULT_TOKENS)
  })

  test('a fixed limit below the share is kept', () => {
    expect(limitForWindow(2_000, 32_000)).toBe(2_000)
  })
})

describe('knownOpenAIContextWindow', () => {
  test('Claude, Gemini and Grok providers have no window limit applied', () => {
    for (const provider of [
      'firstParty',
      'bedrock',
      'vertex',
      'gemini',
      'grok',
    ])
      expect(
        knownOpenAIContextWindow('claude-opus-4-8', provider),
      ).toBeUndefined()
  })
})

describe('windowLimitNote', () => {
  test('states the limit', () => {
    expect(windowLimitNote(16_000, 'characters')).toContain('16000 characters')
  })
})
