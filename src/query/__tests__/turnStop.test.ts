import { describe, expect, test } from 'bun:test'
import { classifyTurnStop } from '../turnStop.js'

describe('classifyTurnStop', () => {
  test('ordinary endings need no investigation', () => {
    expect(classifyTurnStop({ reason: 'completed' })).toMatchObject({
      reason: 'normal',
      needsInvestigation: false,
    })
    expect(classifyTurnStop({ reason: 'aborted_tools' }).reason).toBe(
      'interrupted',
    )
    expect(classifyTurnStop({ reason: 'hook_stopped' }).reason).toBe('hook')
  })

  test('limits, failures and crashes are flagged', () => {
    expect(
      classifyTurnStop({ reason: 'model_error', error: 'rate_limit' }),
    ).toMatchObject({ reason: 'limit', needsInvestigation: true })
    expect(classifyTurnStop({ reason: 'max_turns', turnCount: 9 }).reason).toBe(
      'limit',
    )
    expect(
      classifyTurnStop({ reason: 'model_error', error: 'refusal' }).reason,
    ).toBe('guardrail')
    expect(
      classifyTurnStop({ reason: 'model_error', error: 'api_error' }).reason,
    ).toBe('failure')
    const crash = classifyTurnStop(undefined, new Error('boom'))
    expect(crash.reason).toBe('crash')
    expect(crash.detail).toContain('boom')
  })

  test('a turn with no ending at all is unknown', () => {
    expect(classifyTurnStop(undefined)).toMatchObject({
      reason: 'unknown',
      needsInvestigation: true,
    })
  })
})
