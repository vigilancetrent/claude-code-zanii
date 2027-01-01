import { describe, expect, test } from 'bun:test'
import { SessionLimitTracker } from '../tracker.js'

const priced = { model: 'model-a', modelHasPrice: true }

describe('SessionLimitTracker', () => {
  test('nothing is limited when no limit is set', () => {
    const tracker = new SessionLimitTracker()
    for (let i = 0; i < 500; i++) tracker.recordModelRequest()
    tracker.recordToolCalls(5000)
    const review = tracker.review({
      settingsLimits: undefined,
      costUsd: 1000,
      tokens: 1e9,
      ...priced,
    })
    expect(review.hit).toBeNull()
    expect(review.notices).toEqual([])
  })

  test('the 80 percent warning fires once', () => {
    const tracker = new SessionLimitTracker()
    const input = {
      settingsLimits: { maxTokens: 1000 },
      costUsd: 0,
      tokens: 850,
      ...priced,
    }
    expect(tracker.review(input).notices).toHaveLength(1)
    expect(tracker.review({ ...input, tokens: 900 }).notices).toEqual([])
  })

  test('requests and tool calls from helper agents count toward the shared limit', () => {
    const tracker = new SessionLimitTracker()
    const input = {
      settingsLimits: { maxTurns: 3, maxToolCalls: 100 },
      costUsd: 0,
      tokens: 0,
      ...priced,
    }
    tracker.beginUserTurn()
    tracker.recordModelRequest()
    tracker.recordModelRequest()
    expect(tracker.review(input).hit).toBeNull()
    tracker.recordModelRequest()
    expect(tracker.review(input).hit?.name).toBe('maxTurns')
    tracker.beginUserTurn()
    expect(tracker.review(input).hit).toBeNull()
    tracker.recordToolCalls(60)
    tracker.recordToolCalls(40)
    expect(tracker.review(input).hit?.name).toBe('maxToolCalls')
  })

  test('a raised limit lets the session go on and can warn again', () => {
    const tracker = new SessionLimitTracker()
    const input = {
      settingsLimits: { maxCostUsd: 1 },
      costUsd: 1.2,
      tokens: 0,
      ...priced,
    }
    expect(tracker.review(input).hit?.name).toBe('maxCostUsd')
    tracker.setLimitForSession('maxCostUsd', 2)
    expect(tracker.review(input).hit).toBeNull()
    expect(tracker.review({ ...input, costUsd: 1.7 }).notices).toHaveLength(1)
    tracker.removeLimitForSession('maxCostUsd')
    expect(tracker.review({ ...input, costUsd: 50 }).hit).toBeNull()
  })

  test('flags override settings', () => {
    const tracker = new SessionLimitTracker()
    tracker.setFlagLimits({ maxTokens: 50 })
    expect(tracker.effectiveLimits({ maxTokens: 10, maxTurns: 4 })).toEqual({
      maxTokens: 50,
      maxTurns: 4,
    })
  })

  test('a cost limit on a model without a price is explained once', () => {
    const tracker = new SessionLimitTracker()
    const input = {
      settingsLimits: { maxCostUsd: 5 },
      costUsd: 0,
      tokens: 0,
      model: 'qwen-local',
      modelHasPrice: false,
    }
    const first = tracker.review(input).notices
    expect(first).toHaveLength(1)
    expect(first[0]).toContain('qwen-local')
    expect(first[0]).toContain('/model-price')
    expect(first[0]).toContain('maxTokens')
    expect(tracker.review(input).notices).toEqual([])
  })
})
