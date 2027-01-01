import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getClaudeConfigHomeDir } from '../../../utils/envUtils.js'

mock.module('bun:bundle', () => ({
  feature: (_name: string) => true,
}))

mock.module('src/services/analytics/index.js', () => ({
  logEvent: () => {},
  stripProtoFields: (v: unknown) => v,
}))

let tmpDir: string
let claudeDir: string
const origEnv: Record<string, string | undefined> = {}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'tui-test-'))
  claudeDir = join(tmpDir, '.claude')
  mkdirSync(claudeDir, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = claudeDir
  // getClaudeConfigHomeDir is `memoize(...)` — clear its cache so this
  // suite's CLAUDE_CONFIG_DIR overrides any value cached by an earlier
  // test file in the same process.
  getClaudeConfigHomeDir.cache?.clear?.()
  // Save env vars we may mutate
  origEnv.CLAUDE_CODE_NO_FLICKER = process.env.CLAUDE_CODE_NO_FLICKER
  delete process.env.CLAUDE_CODE_NO_FLICKER
})

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true })
  delete process.env.CLAUDE_CONFIG_DIR
  // Restore env vars
  if (origEnv.CLAUDE_CODE_NO_FLICKER === undefined) {
    delete process.env.CLAUDE_CODE_NO_FLICKER
  } else {
    process.env.CLAUDE_CODE_NO_FLICKER = origEnv.CLAUDE_CODE_NO_FLICKER
  }
})

// Helper: invoke the command's call function
async function invokeCmd(
  args: string,
): Promise<{ type: string; value: string }> {
  const { callTui } = await import('../index.js')
  return callTui(args) as Promise<{ type: string; value: string }>
}

describe('tui command metadata', () => {
  test('has correct name, type, and description', async () => {
    const mod = await import('../index.js')
    const cmd = mod.default
    expect(cmd.name).toBe('tui')
    expect(cmd.type).toBe('local-jsx')
    expect(cmd.description).toContain('flicker')
  })

  test('interactive and noninteractive entries are mutually gated', async () => {
    const mod = await import('../index.js')
    const interactiveEnabled = mod.default.isEnabled?.()
    const nonInteractiveEnabled = mod.tuiNonInteractive.isEnabled?.()

    expect(typeof interactiveEnabled).toBe('boolean')
    expect(nonInteractiveEnabled).toBe(!interactiveEnabled)
  })

  test('supportsNonInteractive is true', async () => {
    const mod = await import('../index.js')
    const cmd = mod.tuiNonInteractive as unknown as {
      supportsNonInteractive: boolean
      type: string
    }
    expect(cmd.type).toBe('local')
    expect(cmd.supportsNonInteractive).toBe(true)
  })

  test('local-jsx no args renders action panel without completing', async () => {
    const { call } = await import('../panel.js')
    const messages: string[] = []

    const node = await call(
      msg => {
        if (msg) messages.push(msg)
      },
      {} as never,
      '',
    )

    expect(node).not.toBeNull()
    expect(messages).toHaveLength(0)
  })

  test('local-jsx explicit args completes through onDone', async () => {
    const { call } = await import('../panel.js')
    const messages: string[] = []

    const node = await call(
      msg => {
        if (msg) messages.push(msg)
      },
      {} as never,
      'status',
    )

    expect(node).toBeNull()
    expect(messages.join('\n')).toContain('TUI Mode Status')
  })
})

describe('the full-screen choice', () => {
  test('is on until it is turned off, and can be turned on again', async () => {
    expect((await invokeCmd('status')).value).toContain('enabled')
    expect((await invokeCmd('off')).value).toContain('disabled')
    expect((await invokeCmd('status')).value).toContain('disabled')
    expect((await invokeCmd('on')).value).toContain('enabled')
    expect((await invokeCmd('status')).value).toContain('enabled')
  })

  test('no argument switches it', async () => {
    expect((await invokeCmd('')).value).toContain('disabled')
    expect((await invokeCmd('')).value).toContain('enabled')
  })

  test('a marker written by an older version still means on', async () => {
    writeFileSync(join(claudeDir, '.tui-mode'), '2026-09-01T00:00:00.000Z')
    expect((await invokeCmd('status')).value).toContain('enabled')
  })
})

describe('tui unknown subcommand', () => {
  test('returns usage text for unknown subcommand', async () => {
    const result = await invokeCmd('foobar')
    expect(result.type).toBe('text')
    expect(result.value).toContain('Usage')
  })
})

describe('tui status env var display', () => {
  test('shows forced-on when CLAUDE_CODE_NO_FLICKER=1', async () => {
    process.env.CLAUDE_CODE_NO_FLICKER = '1'
    const result = await invokeCmd('status')
    expect(result.value).toContain('forced on via env var')
    delete process.env.CLAUDE_CODE_NO_FLICKER
  })

  test('shows forced-off when CLAUDE_CODE_NO_FLICKER=0', async () => {
    process.env.CLAUDE_CODE_NO_FLICKER = '0'
    const result = await invokeCmd('status')
    expect(result.value).toContain('forced off via env var')
    delete process.env.CLAUDE_CODE_NO_FLICKER
  })

  test('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1 forces the classic renderer over CLAUDE_CODE_NO_FLICKER=1', async () => {
    process.env.CLAUDE_CODE_NO_FLICKER = '1'
    process.env.CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN = '1'
    try {
      const { isFullscreenEnvEnabled } = await import(
        '../../../utils/fullscreen.js'
      )
      expect(isFullscreenEnvEnabled()).toBe(false)
      const result = await invokeCmd('status')
      expect(result.value).toContain('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1')
    } finally {
      delete process.env.CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN
      delete process.env.CLAUDE_CODE_NO_FLICKER
    }
  })
})
