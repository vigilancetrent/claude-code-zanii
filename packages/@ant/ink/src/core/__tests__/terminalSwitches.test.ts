import { afterEach, describe, expect, test } from 'bun:test'
import {
  isAltScreenFullRepaintEnabled,
  isEnvSwitchOn,
  resetLegacyConsoleCacheForTesting,
} from '../legacyConsole.js'
import { isControlHReadAsCtrlBackspace } from '../parse-keypress.js'
import { isSynchronizedOutputSupported } from '../terminal.js'

const SWITCHES = [
  'CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT',
  'CLAUDE_CODE_FORCE_SYNC_OUTPUT',
  'TMUX',
] as const
const saved = Object.fromEntries(
  SWITCHES.map(name => [name, process.env[name]]),
)

afterEach(() => {
  for (const name of SWITCHES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
  resetLegacyConsoleCacheForTesting()
})

describe('isEnvSwitchOn', () => {
  test('is off when unset, empty or zero', () => {
    expect(isEnvSwitchOn(undefined)).toBe(false)
    expect(isEnvSwitchOn('')).toBe(false)
    expect(isEnvSwitchOn('0')).toBe(false)
  })

  test('is on for 1 and true', () => {
    expect(isEnvSwitchOn('1')).toBe(true)
    expect(isEnvSwitchOn('TRUE')).toBe(true)
  })
})

describe('isAltScreenFullRepaintEnabled', () => {
  test('is off unless the switch is set', () => {
    delete process.env.CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT
    resetLegacyConsoleCacheForTesting()
    expect(isAltScreenFullRepaintEnabled()).toBe(false)

    process.env.CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT = '1'
    resetLegacyConsoleCacheForTesting()
    expect(isAltScreenFullRepaintEnabled()).toBe(true)
  })
})

describe('isSynchronizedOutputSupported', () => {
  test('CLAUDE_CODE_FORCE_SYNC_OUTPUT wins over the tmux opt-out', () => {
    process.env.TMUX = '/tmp/tmux-1000/default,1,0'
    delete process.env.CLAUDE_CODE_FORCE_SYNC_OUTPUT
    expect(isSynchronizedOutputSupported()).toBe(false)

    process.env.CLAUDE_CODE_FORCE_SYNC_OUTPUT = '1'
    expect(isSynchronizedOutputSupported()).toBe(true)
  })
})

describe('isControlHReadAsCtrlBackspace', () => {
  test('Control+H stays a plain Backspace unless the switch is 1', () => {
    expect(isControlHReadAsCtrlBackspace({})).toBe(false)
    expect(
      isControlHReadAsCtrlBackspace({ CLAUDE_CODE_BS_AS_CTRL_BACKSPACE: '0' }),
    ).toBe(false)
    expect(
      isControlHReadAsCtrlBackspace({ CLAUDE_CODE_BS_AS_CTRL_BACKSPACE: '1' }),
    ).toBe(true)
  })

  test('mintty and cygwin never read Control+H as Ctrl+Backspace', () => {
    expect(
      isControlHReadAsCtrlBackspace({
        CLAUDE_CODE_BS_AS_CTRL_BACKSPACE: '1',
        TERM_PROGRAM: 'mintty',
      }),
    ).toBe(false)
    expect(
      isControlHReadAsCtrlBackspace({
        CLAUDE_CODE_BS_AS_CTRL_BACKSPACE: '1',
        TERM: 'cygwin',
      }),
    ).toBe(false)
  })
})
