import { afterEach, describe, expect, mock, test } from 'bun:test'
import { logMock } from '../../../../tests/mocks/log'
import { debugMock } from '../../../../tests/mocks/debug'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const {
  AUTOCOMPACT_CIRCUIT_COOLDOWN_MS,
  CIRCUIT_BREAKER_USER_MESSAGE,
  isAutoCompactCircuitOpen,
  resetCircuitBreakerNoticeForTesting,
  takeCircuitBreakerNotice,
} = await import('../autoCompact.js')

const TRIPPED_AT = 10_000_000
const tripped = {
  compacted: false,
  turnCounter: 0,
  turnId: '',
  consecutiveFailures: 3,
  circuitTrippedAt: TRIPPED_AT,
}

describe('isAutoCompactCircuitOpen', () => {
  test('is closed below the failure limit', () => {
    expect(isAutoCompactCircuitOpen(undefined, TRIPPED_AT)).toBe(false)
    expect(
      isAutoCompactCircuitOpen(
        { ...tripped, consecutiveFailures: 2 },
        TRIPPED_AT,
      ),
    ).toBe(false)
  })

  test('is open during the cooldown and closes after it', () => {
    expect(isAutoCompactCircuitOpen(tripped, TRIPPED_AT + 1000)).toBe(true)
    expect(
      isAutoCompactCircuitOpen(
        tripped,
        TRIPPED_AT + AUTOCOMPACT_CIRCUIT_COOLDOWN_MS,
      ),
    ).toBe(false)
  })
})

describe('takeCircuitBreakerNotice', () => {
  afterEach(resetCircuitBreakerNoticeForTesting)

  test('returns the message only once', () => {
    expect(takeCircuitBreakerNotice()).toBe(CIRCUIT_BREAKER_USER_MESSAGE)
    expect(takeCircuitBreakerNotice()).toBeNull()
  })
})
