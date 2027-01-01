import { describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'
import type { Tool } from '../../../Tool.js'
import { isConcurrencySafeCall } from '../concurrencySafety.js'

function toolNamed(
  name: string,
  isConcurrencySafe: (input: { limit?: number }) => boolean,
): Tool {
  return {
    name,
    inputSchema: z.strictObject({
      path: z.string(),
      limit: z.number().optional(),
    }),
    isConcurrencySafe,
  } as unknown as Tool
}

describe('isConcurrencySafeCall', () => {
  const readOnly = toolNamed('Read', () => true)

  test('a read-only call with valid input may run in parallel', () => {
    expect(isConcurrencySafeCall(readOnly, { path: 'a', limit: 5 })).toBe(true)
  })

  test('a number sent as a string is repaired before the check', () => {
    const seen: unknown[] = []
    const tool = toolNamed('Read', input => {
      seen.push(input.limit)
      return true
    })
    expect(isConcurrencySafeCall(tool, { path: 'a', limit: '5' })).toBe(true)
    expect(seen).toEqual([5])
  })

  test('the repair does not make a tool that changes things parallel', () => {
    const writer = toolNamed('Write', () => false)
    expect(isConcurrencySafeCall(writer, { path: 'a', limit: '5' })).toBe(false)
  })

  test('input that cannot be repaired runs alone', () => {
    expect(isConcurrencySafeCall(readOnly, { limit: 'many' })).toBe(false)
    expect(isConcurrencySafeCall(readOnly, 'not an object')).toBe(false)
    expect(isConcurrencySafeCall(readOnly, null)).toBe(false)
  })

  test('an unknown tool, or a check that throws, runs alone', () => {
    expect(isConcurrencySafeCall(undefined, { path: 'a' })).toBe(false)
    const throwing = toolNamed('Bash', () => {
      throw new Error('cannot parse')
    })
    expect(isConcurrencySafeCall(throwing, { path: 'a' })).toBe(false)
  })

  test('the caller input is not changed by the repair', () => {
    const input = { path: 'a', limit: '5' }
    isConcurrencySafeCall(readOnly, input)
    expect(input).toEqual({ path: 'a', limit: '5' })
  })
})
