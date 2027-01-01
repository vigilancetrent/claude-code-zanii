import { describe, expect, test } from 'bun:test'
import {
  isExtractionDue,
  resolveExtractionEveryTurns,
} from '../extractionInterval'

describe('resolveExtractionEveryTurns', () => {
  test('defaults to every turn', () => {
    expect(resolveExtractionEveryTurns(undefined, null)).toBe(1)
  })

  test('the setting wins over the flag', () => {
    expect(resolveExtractionEveryTurns(4, 2)).toBe(4)
  })

  test('falls back to the flag, then to 1, for a bad setting', () => {
    expect(resolveExtractionEveryTurns(0, 3)).toBe(3)
    expect(resolveExtractionEveryTurns(2.5, null)).toBe(1)
    expect(resolveExtractionEveryTurns(-1, 'x')).toBe(1)
  })
})

describe('isExtractionDue', () => {
  test('runs on every turn when the interval is 1', () => {
    expect(isExtractionDue(1, 1)).toBe(true)
  })

  test('waits until N turns have passed', () => {
    expect(isExtractionDue(1, 3)).toBe(false)
    expect(isExtractionDue(2, 3)).toBe(false)
    expect(isExtractionDue(3, 3)).toBe(true)
  })
})
