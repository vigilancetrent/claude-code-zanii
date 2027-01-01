import { describe, expect, test } from 'bun:test'
import {
  estimatePromptTokens,
  fitOutputTokensToWindow,
  MIN_OUTPUT_TOKENS,
  OUTPUT_SAFETY_MARGIN_TOKENS,
} from '../outputBudget.js'

describe('fitOutputTokensToWindow', () => {
  test('an unknown window keeps the output limit', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 64_000,
        contextWindow: undefined,
        promptTokens: 190_000,
      }),
    ).toBe(64_000)
  })

  test('a large window with room keeps the output limit', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 64_000,
        contextWindow: 1_000_000,
        promptTokens: 100_000,
      }),
    ).toBe(64_000)
  })

  test('a 128,000 window with a 70,000 prompt gets what is left', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 64_000,
        contextWindow: 128_000,
        promptTokens: 70_000,
      }),
    ).toBe(128_000 - 70_000 - OUTPUT_SAFETY_MARGIN_TOKENS)
  })

  test('a small window lowers the limit even with a short prompt', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 64_000,
        contextWindow: 32_000,
        promptTokens: 4_000,
      }),
    ).toBe(32_000 - 4_000 - OUTPUT_SAFETY_MARGIN_TOKENS)
  })

  test('a prompt that nearly fills the window gets the floor', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 64_000,
        contextWindow: 32_000,
        promptTokens: 31_900,
      }),
    ).toBe(MIN_OUTPUT_TOKENS)
  })

  test('a lower output limit set by the user is not raised', () => {
    expect(
      fitOutputTokensToWindow({
        outputLimit: 512,
        contextWindow: 32_000,
        promptTokens: 31_900,
      }),
    ).toBe(512)
  })
})

describe('estimatePromptTokens', () => {
  test('takes the larger of the reported count and the rough count', () => {
    expect(
      estimatePromptTokens({
        tokensFromLastReply: 0,
        roughMessageTokens: 5_000,
        roughSystemAndToolTokens: 9_000,
      }),
    ).toBe(14_000)
    expect(
      estimatePromptTokens({
        tokensFromLastReply: 40_000,
        roughMessageTokens: 5_000,
        roughSystemAndToolTokens: 9_000,
      }),
    ).toBe(40_000)
  })
})
