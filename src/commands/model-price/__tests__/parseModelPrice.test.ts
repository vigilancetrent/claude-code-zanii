import { describe, expect, test } from 'bun:test'
import {
  MAX_PRICE_PER_MILLION_USD,
  parseModelPriceArgs,
} from '../parseModelPrice.js'

describe('parseModelPriceArgs', () => {
  test('accepts two plain numbers, zero included', () => {
    expect(parseModelPriceArgs('0.5 1.5')).toEqual({ input: 0.5, output: 1.5 })
    expect(parseModelPriceArgs('  0   0 ')).toEqual({ input: 0, output: 0 })
  })

  test('refuses the wrong number of values', () => {
    for (const args of ['', '3', '1 2 3']) {
      expect(parseModelPriceArgs(args)).toHaveProperty('error')
    }
  })

  test('refuses negatives, text, exponents and very large prices', () => {
    const tooLarge = String(MAX_PRICE_PER_MILLION_USD + 1)
    for (const args of [
      '-1 2',
      'abc 2',
      '1e3 2',
      '1 Infinity',
      `1 ${tooLarge}`,
      '$1 $2',
    ]) {
      expect(parseModelPriceArgs(args)).toHaveProperty('error')
    }
  })
})
