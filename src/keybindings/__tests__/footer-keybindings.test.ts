import { describe, expect, test } from 'bun:test'
import type { Key } from '@anthropic/ink'
import { resolveKey } from '@anthropic/ink'
import { DEFAULT_BINDINGS } from '../defaultBindings.js'
import { parseBindings } from '../parser.js'

const bindings = parseBindings(DEFAULT_BINDINGS)

function plainKey(): Key {
  return {
    upArrow: false,
    downArrow: false,
    leftArrow: false,
    rightArrow: false,
    pageDown: false,
    pageUp: false,
    wheelUp: false,
    wheelDown: false,
    home: false,
    end: false,
    return: false,
    escape: false,
    ctrl: false,
    shift: false,
    fn: false,
    tab: false,
    backspace: false,
    delete: false,
    meta: false,
    super: false,
  }
}

describe('Footer context', () => {
  test('x on a selected agent row resolves to footer:close, which stops or clears it', () => {
    expect(resolveKey('x', plainKey(), ['Footer'], bindings)).toEqual({
      type: 'match',
      action: 'footer:close',
    })
  })

  test('x in the Chat context alone is not bound', () => {
    expect(resolveKey('x', plainKey(), ['Chat'], bindings).type).not.toBe(
      'match',
    )
  })
})
