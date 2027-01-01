import { describe, expect, test } from 'bun:test'
import {
  MIN_PROSE_WIDTH,
  parseScrollSpeed,
  resolveProseWidth,
  resolveScrollSpeed,
} from '../fullscreenScroll.js'

describe('parseScrollSpeed', () => {
  test('accepts whole and fractional positive values', () => {
    expect(parseScrollSpeed('3')).toBe(3)
    expect(parseScrollSpeed('0.25')).toBe(0.25)
    expect(parseScrollSpeed(2.5)).toBe(2.5)
  })

  test('caps values above 20', () => {
    expect(parseScrollSpeed('50')).toBe(20)
  })

  test('rejects zero, negative, empty and non-numeric values', () => {
    expect(parseScrollSpeed('0')).toBeUndefined()
    expect(parseScrollSpeed('-2')).toBeUndefined()
    expect(parseScrollSpeed('')).toBeUndefined()
    expect(parseScrollSpeed('fast')).toBeUndefined()
    expect(parseScrollSpeed(undefined)).toBeUndefined()
  })
})

describe('resolveScrollSpeed', () => {
  test('the environment value wins over the stored value', () => {
    expect(resolveScrollSpeed('4', 2)).toBe(4)
  })

  test('the stored value is used when the environment value is unusable', () => {
    expect(resolveScrollSpeed('nope', 2)).toBe(2)
    expect(resolveScrollSpeed(undefined, 0.5)).toBe(0.5)
  })

  test('falls back to one row per event', () => {
    expect(resolveScrollSpeed(undefined, undefined)).toBe(1)
  })
})

describe('resolveProseWidth', () => {
  test('is unset unless a width is configured', () => {
    expect(resolveProseWidth(undefined)).toBeUndefined()
  })

  test('keeps a configured width and never goes below the minimum', () => {
    expect(resolveProseWidth(100)).toBe(100)
    expect(resolveProseWidth(5)).toBe(MIN_PROSE_WIDTH)
  })
})
