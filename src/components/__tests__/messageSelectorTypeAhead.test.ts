import { describe, expect, test } from 'bun:test'
import { typeAheadText } from '../messageSelectorTypeAhead.js'

describe('typeAheadText', () => {
  test('passes ordinary typed text through', () => {
    expect(typeAheadText('a', {})).toBe('a')
    expect(typeAheadText('hello world', {})).toBe('hello world')
  })

  test('keeps the menu navigation letters for the menu', () => {
    for (const letter of ['j', 'k', 'J', 'K']) {
      expect(typeAheadText(letter, {})).toBeUndefined()
    }
  })

  test('ignores control keys and modified keys', () => {
    expect(typeAheadText('a', { ctrl: true })).toBeUndefined()
    expect(typeAheadText('a', { meta: true })).toBeUndefined()
    expect(typeAheadText('', { return: true })).toBeUndefined()
    expect(typeAheadText('\x1b', { escape: true })).toBeUndefined()
    expect(typeAheadText('\t', {})).toBeUndefined()
  })
})
