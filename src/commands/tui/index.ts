import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import { isFullscreenChosen, saveTuiChoice } from '../../utils/fullscreen.js'
import type { Command, LocalCommandResult } from '../../types/command.js'
import { isEnvTruthy } from '../../utils/envUtils.js'

const USAGE_TEXT = [
  'Usage: /tui [subcommand]',
  '',
  '  (no args)   Switch full-screen mode on or off',
  '  on          Full screen: the typing area stays at the bottom',
  '  off         Print into the normal terminal history',
  '  status      Show the current choice',
  '',
  'Full-screen mode is on unless you turn it off. The choice is stored in',
  '~/.zaniicode/.tui-mode and applies from the next start.',
  '',
  'Environment override:',
  '  CLAUDE_CODE_NO_FLICKER=1   force on',
  '  CLAUDE_CODE_NO_FLICKER=0   force off',
  '  CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1   force off, whatever is saved',
].join('\n')

function chooseTui(enabled: boolean): LocalCommandResult {
  saveTuiChoice(enabled)
  return {
    type: 'text',
    value: enabled
      ? 'Full-screen mode enabled. It applies the next time you start ccz. Turn it off with /tui off.'
      : 'Full-screen mode disabled. It applies the next time you start ccz. Turn it on with /tui on.',
  }
}

export async function callTui(args: string): Promise<LocalCommandResult> {
  const sub = args.trim().toLowerCase()

  // ── status ──────────────────────────────────────────────────────────
  if (sub === 'status') {
    const enabled = isFullscreenChosen()
    const envVal = process.env.CLAUDE_CODE_NO_FLICKER
    let envLine: string
    if (isEnvTruthy(process.env.CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN)) {
      envLine =
        'CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1 (forced off via env var)'
    } else if (envVal === '1' || envVal === 'true') {
      envLine = 'CLAUDE_CODE_NO_FLICKER=1 (forced on via env var)'
    } else if (envVal === '0' || envVal === 'false') {
      envLine = 'CLAUDE_CODE_NO_FLICKER=0 (forced off via env var)'
    } else {
      envLine = 'CLAUDE_CODE_NO_FLICKER not set'
    }
    return {
      type: 'text',
      value: [
        '## TUI Mode Status',
        '',
        `  Mode:         ${enabled ? 'enabled' : 'disabled'}`,
        `  Env var:      ${envLine}`,
        '',
        'Note: changes take effect on the next session start.',
      ].join('\n'),
    }
  }

  // ── on ───────────────────────────────────────────────────────────────
  if (sub === 'on') {
    return chooseTui(true)
  }

  // ── off ──────────────────────────────────────────────────────────────
  if (sub === 'off') {
    return chooseTui(false)
  }

  // ── toggle (legacy default) ──────────────────────────────────────────
  if (sub === '' || sub === 'toggle') {
    return chooseTui(!isFullscreenChosen())
  }

  // ── unknown subcommand ───────────────────────────────────────────────
  return {
    type: 'text',
    value: [`Unknown subcommand: "${sub}"`, '', USAGE_TEXT].join('\n'),
  }
}

const tuiCommand: Command = {
  type: 'local-jsx',
  name: 'tui',
  description:
    'Turn full-screen, flicker-free mode on or off (typing area at the bottom)',
  isHidden: false,
  isEnabled: () => !getIsNonInteractiveSession(),
  argumentHint: '[status|on|off|toggle]',
  bridgeSafe: true,
  getBridgeInvocationError: args =>
    args.trim()
      ? undefined
      : 'Use /tui status/on/off/toggle over Remote Control.',
  load: () => import('./panel.js'),
}

export const tuiNonInteractive: Command = {
  type: 'local',
  name: 'tui',
  description:
    'Turn full-screen, flicker-free mode on or off. Subcommands: on, off, status',
  isHidden: false,
  isEnabled: () => getIsNonInteractiveSession(),
  supportsNonInteractive: true,
  bridgeSafe: true,
  load: async () => ({
    call: callTui,
  }),
}

export default tuiCommand
