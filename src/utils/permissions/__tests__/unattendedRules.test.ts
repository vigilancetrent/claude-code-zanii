import { expect, test } from 'bun:test'
import { getUnattendedRulesSection } from '../unattendedRules.js'

test('lists the allowed shell commands and nothing else', () => {
  const text = getUnattendedRulesSection({
    mode: 'acceptEdits',
    alwaysAllowRules: {
      cliArg: ['Bash(bun:*)', 'Read'],
      session: ['Bash(bun:*)'],
    },
  })
  expect(text).toContain('also allowed: Bash(bun:*).')
})

test('says nothing when commands are not limited', () => {
  expect(
    getUnattendedRulesSection({
      mode: 'bypassPermissions',
      alwaysAllowRules: {},
    }),
  ).toBeUndefined()
  expect(
    getUnattendedRulesSection({
      mode: 'default',
      alwaysAllowRules: { cliArg: ['Bash'] },
    }),
  ).toBeUndefined()
})
