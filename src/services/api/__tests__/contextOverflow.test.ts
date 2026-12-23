import { describe, expect, test } from 'bun:test'
import {
  isContextOverflowErrorText,
  parsePromptTooLongTokenCounts,
} from '../errors'

describe('isContextOverflowErrorText', () => {
  test('matches Anthropic phrasing', () => {
    expect(
      isContextOverflowErrorText('Prompt is too long: 1000 tokens > 900'),
    ).toBe(true)
  })

  test('matches OpenAI-compatible context size overflow', () => {
    expect(
      isContextOverflowErrorText(
        '400 request (1048626 tokens) exceeds the available context size (1048576 tokens), try increasing it',
      ),
    ).toBe(true)
  })

  test('matches OpenAI context_length_exceeded code', () => {
    expect(isContextOverflowErrorText('context_length_exceeded')).toBe(true)
    expect(
      isContextOverflowErrorText(
        "This model's maximum context length is 8192 tokens",
      ),
    ).toBe(true)
  })

  test('does not match unrelated errors', () => {
    expect(isContextOverflowErrorText('Request timed out')).toBe(false)
    expect(isContextOverflowErrorText('429 rate limit')).toBe(false)
  })
})

describe('parsePromptTooLongTokenCounts', () => {
  test('parses Anthropic format', () => {
    const r = parsePromptTooLongTokenCounts(
      'Prompt is too long: 1200 tokens > 1000',
    )
    expect(r.actualTokens).toBe(1200)
    expect(r.limitTokens).toBe(1000)
  })

  test('parses OpenAI-compatible format', () => {
    const r = parsePromptTooLongTokenCounts(
      '400 request (1048626 tokens) exceeds the available context size (1048576 tokens)',
    )
    expect(r.actualTokens).toBe(1048626)
    expect(r.limitTokens).toBe(1048576)
  })

  test('returns undefined for unparseable text', () => {
    const r = parsePromptTooLongTokenCounts('something went wrong')
    expect(r.actualTokens).toBeUndefined()
    expect(r.limitTokens).toBeUndefined()
  })
})
