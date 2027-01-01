import type { LocalCommandCall } from '../../types/command.js'
import {
  DEFAULT_SCROLL_SPEED,
  MAX_SCROLL_SPEED,
  parseScrollSpeed,
  readScrollSpeed,
} from '../../utils/fullscreenScroll.js'
import { updateSettingsForSource } from '../../utils/settings/settings.js'

const USAGE = `Usage: /scroll-speed [number above 0 up to ${MAX_SCROLL_SPEED} | reset]`

export type ScrollSpeedRequest =
  | { kind: 'show' }
  | { kind: 'reset' }
  | { kind: 'set'; speed: number }
  | { kind: 'invalid' }

export function parseScrollSpeedRequest(args: string): ScrollSpeedRequest {
  const argument = args.trim().toLowerCase()
  if (argument === '') return { kind: 'show' }
  if (argument === 'reset') return { kind: 'reset' }
  const speed = Number(argument)
  if (!Number.isFinite(speed) || speed <= 0 || speed > MAX_SCROLL_SPEED) {
    return { kind: 'invalid' }
  }
  return { kind: 'set', speed }
}

function environmentOverrideNote(): string {
  const override = parseScrollSpeed(process.env.CLAUDE_CODE_SCROLL_SPEED)
  return override === undefined
    ? ''
    : ` CLAUDE_CODE_SCROLL_SPEED=${override} is set and overrides the saved value.`
}

function saveScrollSpeed(speed: number | undefined): string | undefined {
  const { error } = updateSettingsForSource('userSettings', {
    scrollSpeed: speed,
  })
  return error?.message
}

export const call: LocalCommandCall = async args => {
  const request = parseScrollSpeedRequest(args)
  if (request.kind === 'invalid') return { type: 'text', value: USAGE }
  if (request.kind === 'show') {
    return {
      type: 'text',
      value: `Scroll speed: ${readScrollSpeed()} rows per wheel event.${environmentOverrideNote()}\n${USAGE}`,
    }
  }
  const speed = request.kind === 'set' ? request.speed : undefined
  const saveError = saveScrollSpeed(speed)
  if (saveError !== undefined) {
    return {
      type: 'text',
      value: `Could not save the scroll speed: ${saveError}`,
    }
  }
  return {
    type: 'text',
    value: `Scroll speed set to ${speed ?? DEFAULT_SCROLL_SPEED}.${environmentOverrideNote()}`,
  }
}
