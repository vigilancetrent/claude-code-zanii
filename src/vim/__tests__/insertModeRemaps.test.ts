import { describe, expect, test } from 'bun:test'
import { completesEscapeRemap } from '../insertModeRemaps.js'

describe('completesEscapeRemap', () => {
  const remaps = { jj: 'escape', jk: 'escape' }

  test('matches a configured two-key sequence', () => {
    expect(completesEscapeRemap(remaps, 'j', 'j')).toBe(true)
    expect(completesEscapeRemap(remaps, 'j', 'k')).toBe(true)
  })

  test('ignores other sequences, a missing first key and missing settings', () => {
    expect(completesEscapeRemap(remaps, 'k', 'j')).toBe(false)
    expect(completesEscapeRemap(remaps, null, 'j')).toBe(false)
    expect(completesEscapeRemap(undefined, 'j', 'j')).toBe(false)
    expect(completesEscapeRemap({ jj: 'enter' }, 'j', 'j')).toBe(false)
  })
})
