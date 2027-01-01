import { describe, expect, test } from 'bun:test'
import {
  decideOnRejectedSettings,
  describeRejectedSettingsFiles,
  isStrictSettingsEnabled,
} from '../rejectedSettingsWarning.js'
import type { ValidationError } from '../validation.js'

const BAD_FILE = '/home/u/.zaniicode/settings.json'
const errors: ValidationError[] = [
  { file: BAD_FILE, path: 'cleanupPeriodDays', message: 'Expected number' },
  { file: BAD_FILE, path: 'hooks', message: 'Expected object' },
  { file: BAD_FILE, path: 'a', message: 'bad a' },
  { file: BAD_FILE, path: 'b', message: 'bad b' },
]
const rejectsBadFile = (file: string) => file === BAD_FILE

describe('describeRejectedSettingsFiles', () => {
  test('names the file, the first problems and the consequence', () => {
    const warning = describeRejectedSettingsFiles(errors, rejectsBadFile)
    expect(warning).toContain(BAD_FILE)
    expect(warning).toContain('cleanupPeriodDays: Expected number')
    expect(warning).toContain('and 1 more')
    expect(warning).not.toContain('bad b')
    expect(warning).toContain('hooks are NOT in effect')
    expect(warning).toContain('CCZ_STRICT_SETTINGS=1')
  })

  test('says nothing for a file that still loaded', () => {
    expect(describeRejectedSettingsFiles(errors, () => false)).toBeNull()
  })

  test('ignores MCP configuration errors', () => {
    const mcpOnly: ValidationError[] = [
      {
        file: BAD_FILE,
        path: 'mcpServers.x',
        message: 'bad',
        mcpErrorMetadata: { scope: 'user' },
      },
    ]
    expect(describeRejectedSettingsFiles(mcpOnly, rejectsBadFile)).toBeNull()
  })
})

describe('decideOnRejectedSettings', () => {
  test('carries on with a warning by default', () => {
    const decision = decideOnRejectedSettings(errors, rejectsBadFile, {})
    expect(decision.warning).not.toBeNull()
    expect(decision.shouldExit).toBe(false)
  })

  test('exits when strict settings are switched on', () => {
    const decision = decideOnRejectedSettings(errors, rejectsBadFile, {
      CCZ_STRICT_SETTINGS: '1',
    })
    expect(decision.shouldExit).toBe(true)
  })

  test('never exits when no file was rejected', () => {
    const decision = decideOnRejectedSettings([], rejectsBadFile, {
      CCZ_STRICT_SETTINGS: '1',
    })
    expect(decision).toEqual({ warning: null, shouldExit: false })
  })
})

describe('isStrictSettingsEnabled', () => {
  test('is off unless the variable is truthy', () => {
    expect(isStrictSettingsEnabled({})).toBe(false)
    expect(isStrictSettingsEnabled({ CCZ_STRICT_SETTINGS: '0' })).toBe(false)
    expect(isStrictSettingsEnabled({ CCZ_STRICT_SETTINGS: 'true' })).toBe(true)
  })
})
