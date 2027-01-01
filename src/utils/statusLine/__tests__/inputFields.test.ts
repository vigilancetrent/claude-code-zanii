import { describe, expect, test } from 'bun:test'
import {
  buildPromptCacheField,
  delayUntilNextBoundaryMs,
  PROMPT_CACHE_TTL_MS,
  parseStatusLineRepo,
} from '../inputFields'

describe('parseStatusLineRepo', () => {
  test('parses an https remote', () => {
    expect(parseStatusLineRepo('https://github.com/zanii/ccz.git')).toEqual({
      host: 'github.com',
      owner: 'zanii',
      name: 'ccz',
    })
  })

  test('parses an ssh remote', () => {
    expect(parseStatusLineRepo('git@github.com:zanii/ccz.git')).toEqual({
      host: 'github.com',
      owner: 'zanii',
      name: 'ccz',
    })
  })

  test('keeps the full group path as owner for nested GitLab groups', () => {
    const expected = {
      host: 'gitlab.com',
      owner: 'group/sub/team',
      name: 'app',
    }
    expect(
      parseStatusLineRepo('https://gitlab.com/group/sub/team/app.git'),
    ).toEqual(expected)
    expect(
      parseStatusLineRepo('git@gitlab.com:group/sub/team/app.git'),
    ).toEqual(expected)
  })

  test('returns null for text that is not a remote', () => {
    expect(parseStatusLineRepo('not a remote')).toBeNull()
    expect(parseStatusLineRepo('/local/path/to/repo')).toBeNull()
  })
})

describe('buildPromptCacheField', () => {
  const lastResetAt = 1_700_000_000_000

  test('is absent before any response', () => {
    expect(
      buildPromptCacheField(
        { signature: null, lastResetAt: null, lastHitRate: null },
        lastResetAt,
      ),
    ).toBeUndefined()
  })

  test('reports a warm cache with its expiry in epoch seconds', () => {
    expect(
      buildPromptCacheField(
        { signature: '10|200|800', lastResetAt, lastHitRate: 79 },
        lastResetAt + 1000,
      ),
    ).toEqual({
      warm: true,
      caching_observed: true,
      expires_at: (lastResetAt + PROMPT_CACHE_TTL_MS) / 1000,
      hit_ratio: 0.79,
    })
  })

  test('reports a cold cache after the expiry time', () => {
    const field = buildPromptCacheField(
      { signature: '10|200|800', lastResetAt, lastHitRate: 79 },
      lastResetAt + PROMPT_CACHE_TTL_MS,
    )
    expect(field?.warm).toBe(false)
  })

  test('has no expiry when the provider reported no cache tokens', () => {
    expect(
      buildPromptCacheField(
        { signature: '500|0|0', lastResetAt, lastHitRate: 0 },
        lastResetAt + 1000,
      ),
    ).toEqual({
      warm: false,
      caching_observed: false,
      expires_at: null,
      hit_ratio: 0,
    })
  })
})

describe('delayUntilNextBoundaryMs', () => {
  const nowMs = 1_700_000_000_000
  const nowSeconds = nowMs / 1000

  test('waits for the nearest future boundary', () => {
    const delay = delayUntilNextBoundaryMs(
      [nowSeconds + 600, nowSeconds + 60, undefined, null],
      nowMs,
    )
    expect(delay).toBeGreaterThanOrEqual(60_000)
    expect(delay).toBeLessThan(61_000)
  })

  test('returns null when every boundary has passed', () => {
    expect(
      delayUntilNextBoundaryMs([nowSeconds - 1, nowSeconds], nowMs),
    ).toBeNull()
    expect(delayUntilNextBoundaryMs([], nowMs)).toBeNull()
  })
})
