import { describe, expect, test } from 'bun:test'
import { priceRequest } from '../requestCost.js'
import { type AnswerFacts, emptyAnswerFacts } from '../wireFormat.js'

function factsOf(changes: Partial<AnswerFacts>): AnswerFacts {
  return {
    ...emptyAnswerFacts(),
    inputTokens: 1_000,
    outputTokens: 500,
    ...changes,
  }
}

const JOB_PRICING = {
  qwen4: {
    input_micros_per_million: 1_500_000,
    output_micros_per_million: 3_000_000,
    cache_read_micros_per_million: null,
    cache_write_micros_per_million: null,
  },
}

describe('priceRequest', () => {
  test('job pricing comes first', () => {
    const settings = { qwen4: { input: 100, output: 100 } }
    expect(priceRequest('qwen4', factsOf({}), JOB_PRICING, settings)).toBe(
      3_000,
    )
    expect(priceRequest('qwen4', factsOf({}), null, settings)).toBe(150_000)
  })

  test('a free model costs 0, which is known', () => {
    const free = {
      qwen4: { input_micros_per_million: 0, output_micros_per_million: 0 },
    }
    expect(priceRequest('qwen4', factsOf({}), free, undefined)).toBe(0)
  })

  test('unknown models, tokens and cache prices give null', () => {
    expect(priceRequest('glm-9', factsOf({}), null, undefined)).toBeNull()
    expect(
      priceRequest(
        'qwen4',
        factsOf({ outputTokens: null }),
        JOB_PRICING,
        undefined,
      ),
    ).toBeNull()
    expect(
      priceRequest(
        'qwen4',
        factsOf({ cacheReadTokens: 5 }),
        JOB_PRICING,
        undefined,
      ),
    ).toBeNull()
  })

  test('known Anthropic models use the built-in price', () => {
    const facts = factsOf({
      cacheReadTokens: 1_000,
      cacheWriteTokens: 2_000,
      longCacheWriteTokens: 1_000,
      webSearches: 1,
    })
    expect(priceRequest('claude-sonnet-5', facts, null, undefined)).toBe(
      2_000 + 5_000 + 200 + 2_500 + 4_000 + 10_000,
    )
  })

  test('rounds to whole micros', () => {
    const facts = factsOf({ inputTokens: 1, outputTokens: 0 })
    expect(priceRequest('qwen4', facts, JOB_PRICING, undefined)).toBe(2)
  })
})
