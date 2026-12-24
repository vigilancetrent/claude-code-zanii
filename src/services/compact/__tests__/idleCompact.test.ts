import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION,
  DEFAULT_IDLE_COMPACT_SECONDS,
  type IdleCompactState,
  resolveIdleCompactConfig,
  shouldIdleCompact,
} from '../idleCompact.js'

const NOW = 1_000_000

function idleState(
  overrides: Partial<IdleCompactState> = {},
): IdleCompactState {
  return {
    config: resolveIdleCompactConfig(undefined),
    autoCompactEnabled: true,
    isTurnRunning: false,
    isCompacting: false,
    hasDraftInput: false,
    alreadyAttempted: false,
    idleSince: NOW - DEFAULT_IDLE_COMPACT_SECONDS * 1000,
    tokenCount: 800,
    autoCompactThreshold: 1000,
    ...overrides,
  }
}

describe('resolveIdleCompactConfig', () => {
  test('applies defaults', () => {
    expect(resolveIdleCompactConfig(undefined)).toEqual({
      enabled: true,
      idleMs: DEFAULT_IDLE_COMPACT_SECONDS * 1000,
      minUsageFraction: DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION,
    })
  })

  test('honors settings and rejects out of range values', () => {
    expect(
      resolveIdleCompactConfig({
        enabled: false,
        idleSeconds: 30,
        minUsageFraction: 0.5,
      }),
    ).toEqual({ enabled: false, idleMs: 30_000, minUsageFraction: 0.5 })
    expect(
      resolveIdleCompactConfig({ idleSeconds: -1, minUsageFraction: 2 }),
    ).toEqual({
      enabled: true,
      idleMs: DEFAULT_IDLE_COMPACT_SECONDS * 1000,
      minUsageFraction: DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION,
    })
  })
})

describe('shouldIdleCompact', () => {
  test('compacts when idle long enough and above the usage fraction', () => {
    expect(shouldIdleCompact(idleState(), NOW)).toBe(true)
  })

  test('waits until the idle time has passed', () => {
    expect(shouldIdleCompact(idleState({ idleSince: NOW - 1000 }), NOW)).toBe(
      false,
    )
  })

  test('skips below the usage fraction', () => {
    expect(shouldIdleCompact(idleState({ tokenCount: 600 }), NOW)).toBe(false)
  })

  test('skips while busy, typing, disabled or already attempted', () => {
    const blockers: Partial<IdleCompactState>[] = [
      { isTurnRunning: true },
      { isCompacting: true },
      { hasDraftInput: true },
      { alreadyAttempted: true },
      { autoCompactEnabled: false },
      { config: resolveIdleCompactConfig({ enabled: false }) },
      { autoCompactThreshold: 0 },
    ]
    for (const blocker of blockers) {
      expect(shouldIdleCompact(idleState(blocker), NOW)).toBe(false)
    }
  })
})
