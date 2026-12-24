import { describe, expect, test } from 'bun:test'
import {
  buildCommandArgumentInput,
  matchArgumentCandidates,
} from '../commandArgumentCompletion.js'

describe('matchArgumentCandidates', () => {
  test('prefix matches case-insensitively', () => {
    expect(
      matchArgumentCandidates(['low', 'high', 'xhigh', 'auto'], 'H'),
    ).toEqual(['high'])
  })

  test('dedupes repeated candidates', () => {
    expect(matchArgumentCandidates(['opus', 'Opus', 'opusplan'], 'op')).toEqual(
      ['opus', 'opusplan'],
    )
  })

  test('returns nothing for unknown prefix', () => {
    expect(matchArgumentCandidates(['low'], 'z')).toEqual([])
  })
})

describe('buildCommandArgumentInput', () => {
  test('builds the full command line', () => {
    expect(
      buildCommandArgumentInput({
        id: 'x',
        displayText: 'high',
        metadata: { commandName: 'effort', value: 'high' },
      }),
    ).toBe('/effort high')
  })
})
