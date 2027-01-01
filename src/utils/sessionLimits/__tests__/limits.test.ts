import { describe, expect, test } from 'bun:test'
import {
  findNewLimitWarnings,
  findReachedLimit,
  formatLimitReached,
  mergeSessionLimits,
  parsePositiveFlag,
  raisedLimitValue,
  type SessionTotals,
  sessionLimitsFromFlags,
  shouldExplainMissingPrice,
} from '../limits.js'

const idle: SessionTotals = {
  costUsd: 0,
  tokens: 0,
  turnsThisUserTurn: 0,
  toolCallsThisUserTurn: 0,
}

describe('findReachedLimit', () => {
  test('returns null when no limit is set', () => {
    expect(
      findReachedLimit({}, { ...idle, costUsd: 999, tokens: 9e9 }),
    ).toBeNull()
  })

  test('stops on the cost limit', () => {
    expect(
      findReachedLimit({ maxCostUsd: 2 }, { ...idle, costUsd: 2 }),
    ).toEqual({ name: 'maxCostUsd', limit: 2, current: 2 })
    expect(
      findReachedLimit({ maxCostUsd: 2 }, { ...idle, costUsd: 1.99 }),
    ).toBeNull()
  })

  test('stops on the token limit', () => {
    expect(
      findReachedLimit({ maxTokens: 1000 }, { ...idle, tokens: 1500 })?.name,
    ).toBe('maxTokens')
    expect(
      findReachedLimit({ maxTokens: 1000 }, { ...idle, tokens: 999 }),
    ).toBeNull()
  })

  test('stops on the model request limit for one turn', () => {
    expect(
      findReachedLimit({ maxTurns: 3 }, { ...idle, turnsThisUserTurn: 3 })
        ?.name,
    ).toBe('maxTurns')
    expect(
      findReachedLimit({ maxTurns: 3 }, { ...idle, turnsThisUserTurn: 2 }),
    ).toBeNull()
  })

  test('stops on the tool call limit for one turn', () => {
    expect(
      findReachedLimit(
        { maxToolCalls: 5 },
        { ...idle, toolCallsThisUserTurn: 7 },
      )?.name,
    ).toBe('maxToolCalls')
    expect(
      findReachedLimit(
        { maxToolCalls: 5 },
        { ...idle, toolCallsThisUserTurn: 4 },
      ),
    ).toBeNull()
  })

  test('names the limit and the totals in the message', () => {
    const totals = { ...idle, costUsd: 2.5, tokens: 1234 }
    const hit = findReachedLimit({ maxCostUsd: 2 }, totals)
    const message = formatLimitReached(hit!, totals)
    expect(message).toContain('sessionLimits.maxCostUsd = $2.00')
    expect(message).toContain('cost $2.50')
    expect(message).toContain('1,234 tokens')
  })
})

describe('findNewLimitWarnings', () => {
  test('warns from 80 percent and not before', () => {
    expect(
      findNewLimitWarnings(
        { maxTokens: 1000 },
        { ...idle, tokens: 799 },
        new Set(),
      ),
    ).toEqual([])
    expect(
      findNewLimitWarnings(
        { maxTokens: 1000 },
        { ...idle, tokens: 800 },
        new Set(),
      ).map(w => w.name),
    ).toEqual(['maxTokens'])
  })

  test('does not warn twice or once the limit is reached', () => {
    expect(
      findNewLimitWarnings(
        { maxTokens: 1000 },
        { ...idle, tokens: 900 },
        new Set(['maxTokens'] as const),
      ),
    ).toEqual([])
    expect(
      findNewLimitWarnings(
        { maxTokens: 1000 },
        { ...idle, tokens: 1000 },
        new Set(),
      ),
    ).toEqual([])
  })
})

describe('mergeSessionLimits', () => {
  test('later sources win and a zero removes a limit', () => {
    expect(
      mergeSessionLimits(
        { maxCostUsd: 1, maxTokens: 10 },
        { maxCostUsd: 5 },
        { maxTokens: 0 },
      ),
    ).toEqual({ maxCostUsd: 5 })
  })

  test('ignores values that are not positive numbers', () => {
    expect(
      mergeSessionLimits({ maxTurns: Number.NaN, maxToolCalls: -1 }),
    ).toEqual({})
  })
})

describe('shouldExplainMissingPrice', () => {
  test('only when a cost limit is set, the model has no price, and once', () => {
    expect(shouldExplainMissingPrice({ maxCostUsd: 1 }, false, false)).toBe(
      true,
    )
    expect(shouldExplainMissingPrice({ maxCostUsd: 1 }, true, false)).toBe(
      false,
    )
    expect(shouldExplainMissingPrice({ maxCostUsd: 1 }, false, true)).toBe(
      false,
    )
    expect(shouldExplainMissingPrice({ maxTokens: 1 }, false, false)).toBe(
      false,
    )
  })
})

describe('raisedLimitValue', () => {
  test('doubles until the new limit is above the current total', () => {
    expect(raisedLimitValue(2, 2.1)).toBe(4)
    expect(raisedLimitValue(2, 9)).toBe(16)
  })
})

describe('sessionLimitsFromFlags', () => {
  const flags = {
    maxBudgetUsd: 3,
    maxTurns: 8,
    maxSessionTokens: 1000,
    maxToolCalls: 20,
  }

  test('interactive sessions take all four flags', () => {
    expect(sessionLimitsFromFlags(flags, false)).toEqual({
      maxCostUsd: 3,
      maxTurns: 8,
      maxTokens: 1000,
      maxToolCalls: 20,
    })
  })

  test('print mode leaves the budget and turn flags to the print path', () => {
    expect(sessionLimitsFromFlags(flags, true)).toEqual({
      maxTokens: 1000,
      maxToolCalls: 20,
    })
  })

  test('parsePositiveFlag refuses zero, negatives and text', () => {
    expect(parsePositiveFlag('--max-tool-calls', '12')).toBe(12)
    for (const bad of ['0', '-4', 'many']) {
      expect(() => parsePositiveFlag('--max-tool-calls', bad)).toThrow()
    }
  })
})
