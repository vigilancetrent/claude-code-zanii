import { describe, expect, test } from 'bun:test'
import { parseScrollSpeedRequest } from '../scrollSpeed.js'

describe('parseScrollSpeedRequest', () => {
  test('no argument shows the current speed', () => {
    expect(parseScrollSpeedRequest('  ')).toEqual({ kind: 'show' })
  })

  test('reset clears the saved speed', () => {
    expect(parseScrollSpeedRequest('RESET')).toEqual({ kind: 'reset' })
  })

  test('accepts fractions and the maximum', () => {
    expect(parseScrollSpeedRequest('0.25')).toEqual({
      kind: 'set',
      speed: 0.25,
    })
    expect(parseScrollSpeedRequest('20')).toEqual({ kind: 'set', speed: 20 })
  })

  test('rejects zero, values above 20 and words', () => {
    expect(parseScrollSpeedRequest('0')).toEqual({ kind: 'invalid' })
    expect(parseScrollSpeedRequest('21')).toEqual({ kind: 'invalid' })
    expect(parseScrollSpeedRequest('fast')).toEqual({ kind: 'invalid' })
  })
})
