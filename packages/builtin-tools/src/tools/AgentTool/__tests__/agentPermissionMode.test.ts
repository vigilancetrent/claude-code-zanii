import { describe, expect, test } from 'bun:test'
import {
  isLooserThan,
  resolveAgentPermissionMode,
} from '../agentPermissionMode.js'

const base = { classifierEnabled: true } as const

describe('resolveAgentPermissionMode', () => {
  test('an agent file from a project cannot raise permissions above its parent', () => {
    for (const agentSource of ['projectSettings', 'localSettings', 'plugin']) {
      for (const agentMode of [
        'bypassPermissions',
        'auto',
        'acceptEdits',
      ] as const) {
        for (const parentMode of ['default', 'plan', 'dontAsk'] as const) {
          expect(
            resolveAgentPermissionMode({
              ...base,
              agentMode,
              agentSource,
              parentMode,
            }),
          ).toBeUndefined()
        }
      }
    }
  })

  test('an agent file from a project may make permissions stricter', () => {
    expect(
      resolveAgentPermissionMode({
        ...base,
        agentMode: 'plan',
        agentSource: 'projectSettings',
        parentMode: 'default',
      }),
    ).toBe('plan')
    expect(
      resolveAgentPermissionMode({
        ...base,
        agentMode: 'default',
        agentSource: 'plugin',
        parentMode: 'default',
      }),
    ).toBe('default')
  })

  test('agents the user defined keep the mode the user chose', () => {
    for (const agentSource of [
      'userSettings',
      'flagSettings',
      'policySettings',
      'built-in',
    ]) {
      expect(
        resolveAgentPermissionMode({
          ...base,
          agentMode: 'acceptEdits',
          agentSource,
          parentMode: 'default',
        }),
      ).toBe('acceptEdits')
    }
  })

  test('a parent in bypass, accept edits or auto mode is never overridden', () => {
    for (const parentMode of [
      'bypassPermissions',
      'acceptEdits',
      'auto',
    ] as const) {
      expect(
        resolveAgentPermissionMode({
          ...base,
          agentMode: 'plan',
          agentSource: 'userSettings',
          parentMode,
        }),
      ).toBeUndefined()
    }
  })

  test('without the classifier, auto mode behaves like any other parent mode', () => {
    expect(
      resolveAgentPermissionMode({
        classifierEnabled: false,
        agentMode: 'plan',
        agentSource: 'projectSettings',
        parentMode: 'auto',
      }),
    ).toBe('plan')
  })

  test('no agent mode means the parent mode is kept', () => {
    expect(
      resolveAgentPermissionMode({
        ...base,
        agentMode: undefined,
        agentSource: 'projectSettings',
        parentMode: 'default',
      }),
    ).toBeUndefined()
  })
})

describe('isLooserThan', () => {
  test('orders the modes from strictest to loosest', () => {
    expect(isLooserThan('bypassPermissions', 'auto')).toBe(true)
    expect(isLooserThan('default', 'plan')).toBe(true)
    expect(isLooserThan('dontAsk', 'default')).toBe(false)
    expect(isLooserThan('default', 'default')).toBe(false)
  })
})
