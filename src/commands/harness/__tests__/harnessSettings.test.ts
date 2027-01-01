import { describe, expect, test } from 'bun:test'
import { SettingsSchema } from '../../../utils/settings/types.js'
import { HARNESS_SETTINGS } from '../descriptors.js'
import {
  buildSettingReset,
  buildSettingUpdate,
  findHarnessTarget,
  formatHarnessTable,
  type HarnessTarget,
  parseHarnessArgs,
  readSettingValue,
} from '../harnessSettings.js'

function targetFor(name: string): HarnessTarget {
  const found = findHarnessTarget(name)
  if (!found.ok) throw new Error(found.message)
  return found.value
}

function messageOf(result: { ok: boolean; message?: string }): string {
  return result.ok ? '' : (result.message ?? '')
}

describe('parseHarnessArgs', () => {
  test('no arguments shows the table', () => {
    expect(parseHarnessArgs('  ')).toEqual({ action: 'show' })
  })

  test('set keeps a quoted value with spaces as one value', () => {
    expect(parseHarnessArgs('set postEditChecks.test "bun test"')).toEqual({
      action: 'set',
      name: 'postEditChecks.test',
      rawValue: 'bun test',
    })
  })

  test('reset takes a name and nothing else', () => {
    expect(parseHarnessArgs('reset repoMap')).toEqual({
      action: 'reset',
      name: 'repoMap',
    })
    expect(parseHarnessArgs('reset repoMap true').action).toBe('invalid')
  })

  test('set without a value and unknown verbs are invalid', () => {
    expect(parseHarnessArgs('set repoMap').action).toBe('invalid')
    expect(parseHarnessArgs('delete repoMap').action).toBe('invalid')
  })
})

describe('findHarnessTarget', () => {
  test('refuses permissions, hooks and env and names the right command', () => {
    expect(messageOf(findHarnessTarget('permissions.allow'))).toContain(
      '/permissions',
    )
    expect(messageOf(findHarnessTarget('permissions'))).toContain(
      '/permissions',
    )
    expect(messageOf(findHarnessTarget('hooks.PreToolUse'))).toContain('/hooks')
    expect(messageOf(findHarnessTarget('env.OPENAI_API_KEY'))).toContain(
      '/update-config',
    )
  })

  test('rejects a setting that is not in the list', () => {
    expect(findHarnessTarget('apiKeyHelper').ok).toBe(false)
    expect(findHarnessTarget('providerProfiles.x.apiKey').ok).toBe(false)
  })

  test('an object setting needs its dotted part', () => {
    expect(messageOf(findHarnessTarget('completionChecks'))).toContain(
      'completionChecks.evidence',
    )
    expect(messageOf(findHarnessTarget('toolResultMaxChars'))).toContain(
      'toolResultMaxChars.<tool name>',
    )
  })

  test('a per-tool name keeps dots inside the tool name', () => {
    expect(targetFor('toolResultMaxChars.mcp__a.b__c').path).toEqual([
      'toolResultMaxChars',
      'mcp__a.b__c',
    ])
  })
})

describe('buildSettingUpdate', () => {
  test('builds nested updates for dotted names', () => {
    expect(
      buildSettingUpdate(targetFor('completionChecks.evidence'), 'true'),
    ).toEqual({ ok: true, value: { completionChecks: { evidence: true } } })
    expect(
      buildSettingUpdate(targetFor('postEditChecks.test'), 'bun test'),
    ).toEqual({ ok: true, value: { postEditChecks: { test: 'bun test' } } })
    expect(
      buildSettingUpdate(targetFor('toolResultMaxChars.Grep'), '20_000'),
    ).toEqual({ ok: true, value: { toolResultMaxChars: { Grep: 20000 } } })
  })

  test('parses numbers, choices and lists', () => {
    expect(buildSettingUpdate(targetFor('maxSubagentDepth'), '2')).toEqual({
      ok: true,
      value: { maxSubagentDepth: 2 },
    })
    expect(buildSettingUpdate(targetFor('maxEffortLevel'), 'high')).toEqual({
      ok: true,
      value: { maxEffortLevel: 'high' },
    })
    expect(
      buildSettingUpdate(targetFor('subprocessEnvKeep'), 'OPENAI_API_KEY,FOO'),
    ).toEqual({
      ok: true,
      value: { subprocessEnvKeep: ['OPENAI_API_KEY', 'FOO'] },
    })
  })

  test('gives a clear error for a bad value', () => {
    expect(
      messageOf(buildSettingUpdate(targetFor('maxSubagentDepth'), 'many')),
    ).toContain('whole number')
    expect(
      messageOf(buildSettingUpdate(targetFor('repoMap'), 'maybe')),
    ).toContain('true or false')
    expect(
      messageOf(buildSettingUpdate(targetFor('maxEffortLevel'), 'extreme')),
    ).toContain('low, medium, high, xhigh, max')
    expect(
      messageOf(buildSettingUpdate(targetFor('subprocessEnvKeep'), 'A=B')),
    ).toContain('variable names')
  })

  test('the settings schema rejects a value the parser accepts', () => {
    const result = buildSettingUpdate(targetFor('maxSubagentDepth'), '0')
    expect(result.ok).toBe(false)
    expect(messageOf(result)).toContain('maxSubagentDepth cannot be 0')
  })
})

describe('buildSettingReset', () => {
  test('marks the value for removal at its path', () => {
    expect(buildSettingReset(targetFor('repoMap'))).toEqual({
      repoMap: undefined,
    })
    const nested = buildSettingReset(targetFor('completionChecks.evidence'))
    expect(nested).toEqual({ completionChecks: { evidence: undefined } })
    expect('evidence' in (nested.completionChecks as object)).toBe(true)
  })
})

describe('harness table', () => {
  test('every descriptor points at a field of the settings schema', () => {
    const shape = SettingsSchema().shape as Record<string, unknown>
    for (const descriptor of HARNESS_SETTINGS) {
      expect(shape[descriptor.path[0] as string]).toBeDefined()
    }
  })

  test('shows the current value, the default and a description per row', () => {
    const table = formatHarnessTable({
      maxSubagentDepth: 2,
      completionChecks: { evidence: true },
    })
    const depthRow = table
      .split('\n')
      .find(row => row.startsWith('maxSubagentDepth'))
    expect(depthRow).toMatch(/maxSubagentDepth\s+2\s+3\s+Layers/)
    expect(table).toMatch(/completionChecks\.evidence\s+true\s+false/)
    expect(table).toMatch(/repoMap\s+not set\s+false/)
    expect(table.split('\n').length).toBeGreaterThan(HARNESS_SETTINGS.length)
  })

  test('reads nested values and tolerates missing parents', () => {
    expect(readSettingValue({ a: { b: 1 } }, ['a', 'b'])).toBe(1)
    expect(readSettingValue({}, ['a', 'b'])).toBeUndefined()
    expect(readSettingValue(null, ['a'])).toBeUndefined()
  })
})
