import { describe, expect, test } from 'bun:test'
import type { Key } from '../../core/events/input-event.js'
import { parseBindings, parseKeystroke } from '../parser.js'
import { resolveKeyWithChordState } from '../resolver.js'

const plainKey: Key = {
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

const bindings = parseBindings([
  { context: 'Global', bindings: { 'ctrl+x ctrl+k': 'app:test' } },
])

describe('resolveKeyWithChordState', () => {
  test('pasted text during a pending chord is not swallowed', () => {
    const pending = [parseKeystroke('ctrl+x')]
    const result = resolveKeyWithChordState(
      'hello world',
      plainKey,
      ['Global'],
      bindings,
      pending,
      true,
    )
    expect(result.type).toBe('none')
  })

  test('a typed key during a pending chord still cancels it', () => {
    const pending = [parseKeystroke('ctrl+x')]
    const result = resolveKeyWithChordState(
      'a',
      plainKey,
      ['Global'],
      bindings,
      pending,
    )
    expect(result.type).not.toBe('none')
  })
})
