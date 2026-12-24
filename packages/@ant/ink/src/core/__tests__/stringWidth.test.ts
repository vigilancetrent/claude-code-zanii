import { describe, expect, test } from 'bun:test'
import { stringWidth } from '../stringWidth.js'

describe('stringWidth', () => {
  test('bidi control characters take no columns', () => {
    expect(stringWidth('a\u202eb\u2066c\u2069\u200f')).toBe(3)
  })
})
