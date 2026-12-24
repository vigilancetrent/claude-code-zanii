import { describe, expect, test } from 'bun:test'
import { DOUBLE_SUBMIT_GUARD_MS, isRepeatedSubmit } from '../doubleSubmitGuard'

const last = { text: '/tasks', at: 1000 }

describe('isRepeatedSubmit', () => {
  test('blocks the same text submitted again inside the guard window', () => {
    expect(isRepeatedSubmit(last, '/tasks', 1100, false)).toBe(true)
  })

  test('lets the same text through after the guard window', () => {
    expect(
      isRepeatedSubmit(last, '/tasks', 1000 + DOUBLE_SUBMIT_GUARD_MS, false),
    ).toBe(false)
  })

  test('lets the slash command picked from the suggestion list through right after the prompt box tried to submit it', () => {
    expect(isRepeatedSubmit(last, '/tasks', 1001, true)).toBe(false)
  })

  test('never blocks empty input', () => {
    expect(isRepeatedSubmit({ text: '', at: 1000 }, '', 1001, false)).toBe(
      false,
    )
  })
})
