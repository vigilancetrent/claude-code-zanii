import { describe, expect, test } from 'bun:test'
import { parseChord, pressKeys } from '../../chrome-extension/lib/keys.js'

describe('key names', () => {
  test('a chord becomes a key with modifier bits', () => {
    expect(parseChord('ctrl+a')).toEqual({
      key: 'a',
      code: 'KeyA',
      keyCode: 65,
      modifiers: 2,
    })
    expect(parseChord('cmd+shift+Enter')).toEqual({
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      modifiers: 12,
    })
    expect(parseChord('F5').keyCode).toBe(116)
    expect(() => parseChord('hyper+a')).toThrow('Unknown modifier')
    expect(() => parseChord('NoSuchKey')).toThrow('Unknown key')
  })

  test('a sequence is pressed in order, each key down then up', async () => {
    const sent = []
    await pressKeys('Tab ctrl+a x', 1, async event =>
      sent.push(`${event.type} ${event.key}`),
    )
    expect(sent).toEqual([
      'rawKeyDown Tab',
      'keyUp Tab',
      'rawKeyDown a',
      'keyUp a',
      'keyDown x',
      'keyUp x',
    ])
  })
})
