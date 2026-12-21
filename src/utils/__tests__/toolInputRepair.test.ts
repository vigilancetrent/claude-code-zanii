import { describe, expect, test } from 'bun:test'
import {
  parseToolInput,
  rememberMalformedToolInput,
  takeMalformedToolInputError,
} from '../toolInputRepair.js'

function valueOf(raw: string) {
  const parsed = parseToolInput(raw)
  return parsed.ok ? parsed.value : undefined
}

describe('parseToolInput', () => {
  test('repairs mistakes that lose no text', () => {
    expect(valueOf('{"a":1,"b":[1,2,],}')).toEqual({ a: 1, b: [1, 2] })
    expect(valueOf('{"text":"one\ntwo\tx"}')).toEqual({ text: 'one\ntwo\tx' })
    expect(valueOf('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(valueOf('{"a":1}}')).toEqual({ a: 1 })
    expect(valueOf('{"on":True,"off":False,"none":None}')).toEqual({
      on: true,
      off: false,
      none: null,
    })
    expect(valueOf(JSON.stringify('{"a":1}'))).toEqual({ a: 1 })
  })

  test('leaves text inside strings alone', () => {
    const raw = '{"code":"x = [1,]; True, }","path":"a",}'
    expect(valueOf(raw)).toEqual({ code: 'x = [1,]; True, }', path: 'a' })
  })

  test('never completes a call that was cut off', () => {
    for (const raw of [
      '{"path":"a.ts","content":"line one\nline',
      '{"path":"a.ts","content":"done"',
      '{"path":"a.ts","edits":[{"a":1}',
    ])
      expect(parseToolInput(raw)).toMatchObject({ ok: false, cutOff: true })
  })

  test('rejects what is not an object', () => {
    expect(parseToolInput('[1]')).toMatchObject({ ok: false, cutOff: false })
    expect(parseToolInput('{"a": "b" "c"}')).toMatchObject({ ok: false })
  })
})

test('the error says what went wrong and is given once', () => {
  rememberMalformedToolInput('t1', {
    raw: '{"content":"half a fi',
    cutOff: true,
    reason: 'Unterminated string',
  })
  const error = takeMalformedToolInputError('t1', 'Write')
  expect(error).toContain('did not run')
  expect(error).toContain('cut off')
  expect(error).toContain('half a fi')
  expect(takeMalformedToolInputError('t1', 'Write')).toBeUndefined()
})
