import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { STOP_CODES } from '../eventSchema.js'
import {
  CONTINUE_REASONS,
  decideStop,
  type RunOutcome,
  STATUS_OF_STOP_CODE,
  STOP_CODE_OF_RESULT_SUBTYPE,
  STOP_CODE_OF_TERMINAL,
} from '../stopCodes.js'

const SOURCE_FOLDER = resolve(import.meta.dir, '..', '..')
const ABORT_WITHOUT_TERMINAL = 'interrupted'
const DECIDED_BY_TERMINAL = 'error_during_execution'

function readSource(name: string): string {
  return readFileSync(resolve(SOURCE_FOLDER, name), 'utf8')
}

function quotedWordsAfter(source: string, field: RegExp): Set<string> {
  const words = [...source.matchAll(field)].flatMap(match =>
    [...match[1]!.matchAll(/'([a-z0-9_]+)'/g)].map(word => word[1]!),
  )
  return new Set(words)
}

const FINISHED: RunOutcome = {
  resultSubtype: 'success',
  isErrorResult: false,
  finalText: 'all good',
  terminal: { reason: 'completed' },
  mainAnswer: { ok: true, errorKind: null, isRefused: false },
  isLimitReached: false,
  isInterrupted: false,
}

function stopCodeFor(changes: Partial<RunOutcome>) {
  return decideStop({ ...FINISHED, ...changes }).stopCode
}

describe('stop code coverage', () => {
  test('every exit reason in query.ts has a mapping', () => {
    const reasons = quotedWordsAfter(
      readSource('query.ts'),
      /\breason:([^,}]*(?:\?[^,}]*)?)[,}]/g,
    )
    expect(reasons.size).toBeGreaterThan(15)
    const unmapped = [...reasons].filter(
      reason =>
        !(reason in STOP_CODE_OF_TERMINAL) &&
        !(reason in CONTINUE_REASONS) &&
        reason !== ABORT_WITHOUT_TERMINAL,
    )
    expect(unmapped).toEqual([])
  })

  test('every error result subtype has a mapping', () => {
    const subtypes = quotedWordsAfter(
      readSource('QueryEngine.ts') + readSource('cli/print.ts'),
      /\bsubtype:\s*('error_[a-z_]+')/g,
    )
    expect(subtypes.size).toBeGreaterThan(3)
    const unmapped = [...subtypes].filter(
      subtype =>
        !(subtype in STOP_CODE_OF_RESULT_SUBTYPE) &&
        subtype !== DECIDED_BY_TERMINAL,
    )
    expect(unmapped).toEqual([])
  })

  test('every stop code has a status', () => {
    expect(Object.keys(STATUS_OF_STOP_CODE).sort()).toEqual(
      [...STOP_CODES].sort(),
    )
  })
})

describe('decideStop', () => {
  test('a normal end is finished and has no detail', () => {
    expect(decideStop(FINISHED)).toEqual({ stopCode: 'finished', detail: null })
  })

  test('a line starting with NEEDS YOU asks for a person', () => {
    expect(stopCodeFor({ finalText: 'x\nNEEDS YOU: pick' })).toBe(
      'needs_person',
    )
    expect(stopCodeFor({ finalText: 'it NEEDS YOU' })).toBe('finished')
  })

  test('the token limit wins over the abort it causes', () => {
    expect(
      stopCodeFor({
        isLimitReached: true,
        isInterrupted: true,
        terminal: { reason: 'aborted_tools' },
      }),
    ).toBe('out_of_budget')
  })

  test('a signal is interrupted even without a result', () => {
    expect(stopCodeFor({ isInterrupted: true, resultSubtype: null })).toBe(
      'interrupted',
    )
  })

  test.each([
    ['connection_failed', 'model_down'],
    ['timeout', 'model_down'],
    ['overloaded', 'model_down'],
    ['rate_limited', 'model_down'],
    ['bad_response', 'model_down'],
    ['model_not_found', 'model_down'],
    ['aborted', 'model_down'],
    ['cut_off', 'model_down'],
    ['prompt_too_long', 'context_full'],
    ['auth', 'internal_error'],
    ['other', 'internal_error'],
  ] as const)('a failed model answer (%s) is %s', (errorKind, expected) => {
    expect(
      stopCodeFor({
        isErrorResult: true,
        terminal: { reason: 'model_error', error: 'api_error' },
        mainAnswer: { ok: false, errorKind, isRefused: false },
      }),
    ).toBe(expected)
  })

  test('an answer cut off in the middle is never finished', () => {
    expect(
      stopCodeFor({
        mainAnswer: { ok: false, errorKind: 'cut_off', isRefused: false },
      }),
    ).toBe('model_down')
  })

  test('a refusal is refused even when the loop ended normally', () => {
    expect(
      stopCodeFor({
        mainAnswer: { ok: true, errorKind: null, isRefused: true },
      }),
    ).toBe('refused')
  })

  test('result subtypes and guards map to their codes', () => {
    expect(
      stopCodeFor({ resultSubtype: 'error_max_turns', terminal: undefined }),
    ).toBe('stuck')
    expect(
      stopCodeFor({
        resultSubtype: 'error_max_budget_usd',
        terminal: undefined,
      }),
    ).toBe('out_of_budget')
    expect(stopCodeFor({ terminal: { reason: 'repeated_tool_call' } })).toBe(
      'stuck',
    )
    expect(stopCodeFor({ terminal: { reason: 'prompt_too_long' } })).toBe(
      'context_full',
    )
    expect(
      stopCodeFor({
        terminal: { reason: 'model_error', error: 'max_output_tokens' },
      }),
    ).toBe('stuck')
    expect(stopCodeFor({ resultSubtype: null })).toBe('internal_error')
  })
})
