import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  decideSensitiveRead,
  isExplicitAskRule,
  pathNeedsUserApprovalToRead,
  type SensitiveReadFacts,
} from '../sensitiveReadGuard'

const SECRET_READ_IN_AUTO_MODE: SensitiveReadFacts = {
  isAutoMode: true,
  isReadOnlyPathTool: true,
  currentBehavior: 'allow',
  decidedByRule: false,
  hasReadAllowRuleForPath: false,
  pathNeedsUserApproval: true,
  canPromptUser: true,
}

describe('decideSensitiveRead', () => {
  test('prompts for a secret file the working folder would allow', () => {
    expect(decideSensitiveRead(SECRET_READ_IN_AUTO_MODE)).toBe('prompt')
  })

  test('prompts for a secret file outside the project', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        currentBehavior: 'ask',
      }),
    ).toBe('prompt')
  })

  test('denies when no prompt can be shown', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        canPromptUser: false,
      }),
    ).toBe('deny')
  })

  test('leaves ordinary files alone', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        pathNeedsUserApproval: false,
      }),
    ).toBe('unchanged')
  })

  test('honours an explicit read allow rule for the path', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        hasReadAllowRuleForPath: true,
      }),
    ).toBe('unchanged')
  })

  test('honours a decision that already came from a rule', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        decidedByRule: true,
      }),
    ).toBe('unchanged')
  })

  test('never turns a deny into a prompt', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        currentBehavior: 'deny',
      }),
    ).toBe('unchanged')
  })

  test('does not apply outside auto mode', () => {
    expect(
      decideSensitiveRead({ ...SECRET_READ_IN_AUTO_MODE, isAutoMode: false }),
    ).toBe('unchanged')
  })

  test('does not apply to tools that write', () => {
    expect(
      decideSensitiveRead({
        ...SECRET_READ_IN_AUTO_MODE,
        isReadOnlyPathTool: false,
      }),
    ).toBe('unchanged')
  })
})

describe('isExplicitAskRule', () => {
  const rule = (ruleBehavior: 'ask' | 'allow') => ({
    type: 'rule' as const,
    rule: {
      source: 'userSettings' as const,
      ruleBehavior,
      ruleValue: { toolName: 'Read' },
    },
  })

  test('is true for an ask rule', () => {
    expect(isExplicitAskRule(rule('ask'))).toBe(true)
  })

  test('is false for an allow rule, another reason, or no reason', () => {
    expect(isExplicitAskRule(rule('allow'))).toBe(false)
    expect(isExplicitAskRule({ type: 'workingDir', reason: 'outside' })).toBe(
      false,
    )
    expect(isExplicitAskRule(undefined)).toBe(false)
  })
})

describe('pathNeedsUserApprovalToRead', () => {
  test('a short-form name outside the temporary folder needs approval', () => {
    expect(
      pathNeedsUserApprovalToRead('C:\\Users\\someone\\SSH~1\\config'),
    ).toBe(true)
  })

  test('a short-form path inside the temporary folder does not, unless the file is a secret', () => {
    const insideTemp = join(tmpdir(), 'BUILD~1', 'output.txt')
    expect(pathNeedsUserApprovalToRead(insideTemp)).toBe(false)
    expect(pathNeedsUserApprovalToRead(join(tmpdir(), 'BUILD~1', '.env'))).toBe(
      true,
    )
  })
})
