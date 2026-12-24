import { describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../tests/mocks/debug'

mock.module('src/utils/debug.ts', debugMock)

const { findOtherSessionHolder } = await import(
  'src/utils/concurrentSessions.js'
)

describe('findOtherSessionHolder', () => {
  const alive = (pid: number) => pid !== 300

  test('returns a live pid holding the same session', () => {
    const records = [
      { pid: 100, sessionId: 'other' },
      { pid: 200, sessionId: 'abc' },
    ]
    expect(findOtherSessionHolder(records, 'abc', 1, alive)).toBe(200)
  })

  test('ignores this process', () => {
    expect(
      findOtherSessionHolder([{ pid: 1, sessionId: 'abc' }], 'abc', 1, alive),
    ).toBeUndefined()
  })

  test('ignores stale records with dead pids', () => {
    expect(
      findOtherSessionHolder([{ pid: 300, sessionId: 'abc' }], 'abc', 1, alive),
    ).toBeUndefined()
  })

  test('ignores malformed records', () => {
    expect(
      findOtherSessionHolder(
        [{ pid: '200', sessionId: 'abc' }, {}],
        'abc',
        1,
        alive,
      ),
    ).toBeUndefined()
  })
})
