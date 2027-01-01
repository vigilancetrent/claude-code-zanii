import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { debugMock } from '../../../../../tests/mocks/debug'

mock.module('src/utils/debug.ts', debugMock)

const {
  REFUSAL_LIFETIME_MS,
  readRefusedParameters,
  refusalKey,
  writeRefusedParameters,
} = await import('../refusedParameters.js')
const {
  _resetEffortOverridesForTests,
  applyEffortOverride,
  rememberEffortRejection,
} = await import('../requestBody.js')

const SERVER = 'http://10.0.0.5:8135/v1'
const NOW = 1_800_000_000_000

describe('the refused parameters cache', () => {
  let folder: string
  let path: string

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'refused-parameters-'))
    path = join(folder, 'cache', 'refused-parameters.json')
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  test('a missing or broken file reads as empty', () => {
    expect(readRefusedParameters(path, NOW)).toEqual({})
    writeFileSync(join(folder, 'broken.json'), '{not json')
    expect(readRefusedParameters(join(folder, 'broken.json'), NOW)).toEqual({})
  })

  test('what is written is read back under the server and model', () => {
    const key = refusalKey(SERVER, 'qwen4')
    writeRefusedParameters(path, key, { effort: null }, NOW)
    writeRefusedParameters(path, key, { thinkingOff: true }, NOW + 1)
    expect(readRefusedParameters(path, NOW + 2)[key]).toEqual({
      refusedAt: NOW + 1,
      effort: null,
      thinkingOff: true,
    })
  })

  test('the same model on another server has no entry', () => {
    writeRefusedParameters(path, refusalKey(SERVER, 'qwen4'), { effort: 'low' })
    const other = refusalKey('http://10.0.0.9:8000/v1', 'qwen4')
    expect(readRefusedParameters(path)[other]).toBeUndefined()
    expect(refusalKey(`${SERVER}/`, 'qwen4')).toBe(refusalKey(SERVER, 'qwen4'))
  })

  test('an entry expires after seven days', () => {
    const key = refusalKey(SERVER, 'qwen4')
    writeRefusedParameters(path, key, { effort: 'medium' }, NOW)
    const lastMoment = NOW + REFUSAL_LIFETIME_MS - 1
    expect(readRefusedParameters(path, lastMoment)[key]?.effort).toBe('medium')
    expect(readRefusedParameters(path, NOW + REFUSAL_LIFETIME_MS)).toEqual({})
  })

  test('entries with a wrong shape are dropped', () => {
    writeFileSync(
      join(folder, 'odd.json'),
      JSON.stringify({
        entries: {
          a: { refusedAt: 'yesterday', effort: null },
          b: { refusedAt: NOW, effort: 'enormous' },
          c: 7,
        },
      }),
    )
    expect(readRefusedParameters(join(folder, 'odd.json'), NOW + 1)).toEqual({
      b: { refusedAt: NOW },
    })
  })
})

describe('a learned effort refusal', () => {
  beforeEach(() => _resetEffortOverridesForTests())

  test('applies to that server only', () => {
    rememberEffortRejection('qwen4', 'high', 'reasoning_effort unknown', SERVER)
    expect(applyEffortOverride('qwen4', 'high', SERVER)).toBeUndefined()
    expect(applyEffortOverride('qwen4', 'high', 'http://other/v1')).toBe('high')
  })
})
