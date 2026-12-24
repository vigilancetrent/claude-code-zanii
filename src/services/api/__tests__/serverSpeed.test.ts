import { afterEach, describe, expect, test } from 'bun:test'
import {
  computeServerSpeed,
  estimateCompactionSeconds,
  getRequestTimeoutMs,
  getServerSpeedForModel,
  getSlowServerCompactThreshold,
  recordServerSpeed,
  resetServerSpeedForTesting,
} from '../serverSpeed.js'

const ONE_MILLION_WINDOW = 1_000_000
const SLOW_SERVER = { promptTokensPerSecond: 2_000, outputTokensPerSecond: 47 }

describe('computeServerSpeed', () => {
  test('splits prompt and output speed at the first token', () => {
    expect(
      computeServerSpeed({
        inputTokens: 20_000,
        outputTokens: 470,
        timeToFirstTokenMs: 10_000,
        totalMs: 20_000,
      }),
    ).toEqual({ promptTokensPerSecond: 2_000, outputTokensPerSecond: 47 })
  })

  test('returns null when timings or tokens are missing', () => {
    const base = {
      inputTokens: 10,
      outputTokens: 10,
      timeToFirstTokenMs: 100,
      totalMs: 200,
    }
    expect(computeServerSpeed({ ...base, outputTokens: 0 })).toBeNull()
    expect(computeServerSpeed({ ...base, timeToFirstTokenMs: 0 })).toBeNull()
    expect(computeServerSpeed({ ...base, totalMs: 100 })).toBeNull()
  })
})

describe('recordServerSpeed', () => {
  afterEach(resetServerSpeedForTesting)

  test('returns the latest sample for a model across base URLs', () => {
    const timing = {
      inputTokens: 10_000,
      outputTokens: 100,
      timeToFirstTokenMs: 1_000,
      totalMs: 2_000,
    }
    recordServerSpeed('http://a/v1', 'muse', timing)
    recordServerSpeed('http://b/v1', 'muse', { ...timing, outputTokens: 80 })
    expect(getServerSpeedForModel('muse')?.outputTokensPerSecond).toBe(80)
    expect(getServerSpeedForModel('other')).toBeUndefined()
  })
})

describe('getRequestTimeoutMs', () => {
  afterEach(() => {
    delete process.env.API_TIMEOUT_MS
  })

  test('uses API_TIMEOUT_MS or the client default', () => {
    expect(getRequestTimeoutMs()).toBe(600_000)
    process.env.API_TIMEOUT_MS = '1200000'
    expect(getRequestTimeoutMs()).toBe(1_200_000)
  })
})

describe('getSlowServerCompactThreshold', () => {
  test('estimates a 1M conversation at 47 tok/s as far over the timeout', () => {
    expect(estimateCompactionSeconds(SLOW_SERVER, 900_000)).toBeGreaterThan(600)
  })

  test('keeps the threshold when there is no measurement', () => {
    expect(
      getSlowServerCompactThreshold(
        930_000,
        ONE_MILLION_WINDOW,
        undefined,
        600_000,
      ),
    ).toBe(930_000)
  })

  test('keeps the threshold when the server is fast enough', () => {
    const fast = { promptTokensPerSecond: 50_000, outputTokensPerSecond: 200 }
    expect(
      getSlowServerCompactThreshold(930_000, ONE_MILLION_WINDOW, fast, 600_000),
    ).toBe(930_000)
  })

  test('lowers the threshold to what fits in the safe part of the timeout', () => {
    const threshold = getSlowServerCompactThreshold(
      930_000,
      ONE_MILLION_WINDOW,
      { promptTokensPerSecond: 1_500, outputTokensPerSecond: 47 },
      1_200_000,
    )
    expect(threshold).toBe(Math.floor((600 - 8_000 / 47) * 1_500))
    expect(threshold).toBeLessThan(930_000)
  })

  test('never goes below half the window', () => {
    expect(
      getSlowServerCompactThreshold(
        930_000,
        ONE_MILLION_WINDOW,
        SLOW_SERVER,
        600_000,
      ),
    ).toBe(500_000)
  })
})

describe('small requests', () => {
  test('are not used as speed samples', () => {
    expect(
      computeServerSpeed({
        inputTokens: 600,
        outputTokens: 20,
        timeToFirstTokenMs: 900,
        totalMs: 1_200,
      }),
    ).toBeNull()
  })
})
