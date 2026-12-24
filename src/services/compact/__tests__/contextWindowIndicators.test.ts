import { afterEach, describe, expect, mock, test } from 'bun:test'
import { logMock } from '../../../../tests/mocks/log'
import { debugMock } from '../../../../tests/mocks/debug'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { getAutoCompactContextWindow } = await import('../autoCompact.js')
const { calculateContextPercentages, getContextWindowForModel } = await import(
  '../../../utils/context.js'
)

const usage = {
  input_tokens: 50_000,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}

describe('getAutoCompactContextWindow', () => {
  afterEach(() => {
    delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW
  })

  test('caps the model window at the auto-compact window', () => {
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '100000'
    expect(getAutoCompactContextWindow('claude-sonnet-4-5')).toBe(100_000)
  })

  test('falls back to the model window when unset or invalid', () => {
    const modelWindow = getContextWindowForModel('claude-sonnet-4-5')
    expect(getAutoCompactContextWindow('claude-sonnet-4-5')).toBe(modelWindow)
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = 'abc'
    expect(getAutoCompactContextWindow('claude-sonnet-4-5')).toBe(modelWindow)
  })
})

describe('calculateContextPercentages', () => {
  test('returns null for a zero or missing window', () => {
    expect(calculateContextPercentages(usage, 0).used).toBeNull()
    expect(
      calculateContextPercentages(usage, undefined as unknown as number).used,
    ).toBeNull()
  })

  test('clamps at 100', () => {
    expect(calculateContextPercentages(usage, 10_000).used).toBe(100)
  })
})
