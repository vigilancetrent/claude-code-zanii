import { describe, expect, test } from 'bun:test'
import { isCoalescedEnter, stripCoalescedEnters } from '../coalescedEnter.js'

describe('isCoalescedEnter', () => {
  test('text followed by one or more Enters is a submit', () => {
    expect(isCoalescedEnter('o\r')).toBe(true)
    expect(isCoalescedEnter('hello\r\r')).toBe(true)
    expect(isCoalescedEnter('\r\r')).toBe(true)
  })

  test('a lone Enter, pasted lines and the backslash binding are not', () => {
    expect(isCoalescedEnter('\r')).toBe(false)
    expect(isCoalescedEnter('a\rb\r')).toBe(false)
    expect(isCoalescedEnter('\\\r')).toBe(false)
    expect(isCoalescedEnter('abc')).toBe(false)
  })

  test('strips only coalesced Enters', () => {
    expect(stripCoalescedEnters('hello\r\r')).toBe('hello')
    expect(stripCoalescedEnters('a\rb')).toBe('a\rb')
    expect(stripCoalescedEnters('\r')).toBe('\r')
  })
})
