import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MCP_TOOL_TIMEOUT_MS,
  formatMcpToolTimeoutMessage,
  formatToolCallTimeoutMessage,
  MCP_TOOL_TIMEOUT_ENV_NAME,
  MCP_TOOL_TIMEOUT_SETTING_NAME,
  parseTimeoutMs,
  resolveMcpToolTimeoutMs,
  resolveToolCallTimeoutMs,
  runWithTimeLimit,
  TOOL_CALL_TIMEOUT_SETTING_NAME,
  TOOLS_THAT_MANAGE_THEIR_OWN_TIME,
} from '../toolTimeLimits.js'

const INVALID_VALUES: unknown[] = [
  0,
  -5,
  0.4,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  '',
  'abc',
  '0',
  '-10',
  null,
  undefined,
  {},
  true,
]

describe('parseTimeoutMs', () => {
  test('rejects zero, negative and non-numeric values', () => {
    for (const value of INVALID_VALUES) {
      expect(parseTimeoutMs(value)).toBeUndefined()
    }
  })

  test('accepts positive numbers and numeric strings', () => {
    expect(parseTimeoutMs(1500)).toBe(1500)
    expect(parseTimeoutMs('60000')).toBe(60000)
    expect(parseTimeoutMs(1500.9)).toBe(1500)
  })

  test('clamps to the longest delay a timer supports', () => {
    expect(parseTimeoutMs(10 ** 12)).toBe(2_147_483_647)
  })
})

describe('resolveMcpToolTimeoutMs', () => {
  test('defaults to 30 minutes', () => {
    expect(DEFAULT_MCP_TOOL_TIMEOUT_MS).toBe(1_800_000)
    expect(
      resolveMcpToolTimeoutMs({ envValue: undefined, settingValue: undefined }),
    ).toBe(DEFAULT_MCP_TOOL_TIMEOUT_MS)
  })

  test('setting beats the default', () => {
    expect(
      resolveMcpToolTimeoutMs({ envValue: undefined, settingValue: 5000 }),
    ).toBe(5000)
  })

  test('environment variable beats the setting', () => {
    expect(
      resolveMcpToolTimeoutMs({ envValue: '7000', settingValue: 5000 }),
    ).toBe(7000)
  })

  test('invalid environment value falls back to the setting', () => {
    expect(resolveMcpToolTimeoutMs({ envValue: '0', settingValue: 5000 })).toBe(
      5000,
    )
  })

  test('invalid values everywhere fall back to the default', () => {
    for (const value of INVALID_VALUES) {
      expect(
        resolveMcpToolTimeoutMs({ envValue: value, settingValue: value }),
      ).toBe(DEFAULT_MCP_TOOL_TIMEOUT_MS)
    }
  })
})

describe('resolveToolCallTimeoutMs', () => {
  test('unset setting means no limit', () => {
    expect(
      resolveToolCallTimeoutMs({ toolName: 'Read', settingValue: undefined }),
    ).toBeUndefined()
  })

  test('exempt tools are never limited', () => {
    expect(TOOLS_THAT_MANAGE_THEIR_OWN_TIME.size).toBeGreaterThan(0)
    for (const toolName of TOOLS_THAT_MANAGE_THEIR_OWN_TIME) {
      expect(
        resolveToolCallTimeoutMs({ toolName, settingValue: 1000 }),
      ).toBeUndefined()
    }
  })

  test('other tools get the configured limit', () => {
    expect(
      resolveToolCallTimeoutMs({ toolName: 'Read', settingValue: 1000 }),
    ).toBe(1000)
    expect(
      resolveToolCallTimeoutMs({
        toolName: 'mcp__server__tool',
        settingValue: 1000,
      }),
    ).toBe(1000)
  })

  test('invalid values mean no limit', () => {
    for (const value of INVALID_VALUES) {
      expect(
        resolveToolCallTimeoutMs({ toolName: 'Read', settingValue: value }),
      ).toBeUndefined()
    }
  })
})

describe('timeout messages', () => {
  test('MCP message names the tool, the seconds and both overrides', () => {
    const message = formatMcpToolTimeoutMessage({
      serverName: 'files',
      toolName: 'search',
      timeoutMs: 1_800_000,
    })
    expect(message).toContain('"files"')
    expect(message).toContain('"search"')
    expect(message).toContain('timed out after 1800 seconds')
    expect(message).toContain('may still be running on the server')
    expect(message).toContain(MCP_TOOL_TIMEOUT_SETTING_NAME)
    expect(message).toContain(MCP_TOOL_TIMEOUT_ENV_NAME)
  })

  test('general message names the tool, the seconds and the setting', () => {
    const message = formatToolCallTimeoutMessage({
      toolName: 'WebFetch',
      timeoutMs: 90_000,
    })
    expect(message).toContain('"WebFetch"')
    expect(message).toContain('timed out after 90 seconds')
    expect(message).toContain('may still be running')
    expect(message).toContain(TOOL_CALL_TIMEOUT_SETTING_NAME)
  })
})

describe('runWithTimeLimit', () => {
  test('returns the result when the call finishes in time', async () => {
    const result = await runWithTimeLimit(
      async () => 'done',
      1000,
      () => new Error('late'),
    )
    expect(result).toBe('done')
  })

  test('rejects with the timeout error when the call hangs', async () => {
    let timeoutHandlerRuns = 0
    const hung = new Promise<string>(() => {})
    await expect(
      runWithTimeLimit(
        () => hung,
        10,
        () => {
          timeoutHandlerRuns += 1
          return new Error('late')
        },
      ),
    ).rejects.toThrow('late')
    expect(timeoutHandlerRuns).toBe(1)
  })

  test('passes through an error thrown by the call', async () => {
    await expect(
      runWithTimeLimit(
        () => {
          throw new Error('broken')
        },
        1000,
        () => new Error('late'),
      ),
    ).rejects.toThrow('broken')
  })
})
