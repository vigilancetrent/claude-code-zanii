import type { LocalCommandCall } from '../../types/command.js'
import {
  getSettings_DEPRECATED,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import {
  buildSettingReset,
  buildSettingUpdate,
  findHarnessTarget,
  formatHarnessTable,
  formatSettingValue,
  type HarnessTarget,
  parseHarnessArgs,
  readSettingValue,
} from './harnessSettings.js'

type SettingsRecord = Record<string, unknown>

function currentSettings(): SettingsRecord {
  return (getSettings_DEPRECATED() ?? {}) as SettingsRecord
}

function save(update: SettingsRecord): string | undefined {
  const result = updateSettingsForSource('userSettings', update)
  return result.error ? `Failed to save: ${result.error.message}` : undefined
}

function effectiveValueLine(target: HarnessTarget): string {
  const value = readSettingValue(currentSettings(), target.path)
  return value === undefined
    ? `default (${target.descriptor.defaultLabel})`
    : formatSettingValue(value)
}

export function runHarnessCommand(args: string): string {
  const request = parseHarnessArgs(args)
  if (request.action === 'show') return formatHarnessTable(currentSettings())
  if (request.action === 'invalid') return request.message

  const target = findHarnessTarget(request.name)
  if (!target.ok) return target.message
  const name = target.value.path.join('.')

  if (request.action === 'reset') {
    const failure = save(buildSettingReset(target.value))
    if (failure) return failure
    return `${name} removed from your user settings. Now: ${effectiveValueLine(target.value)}.`
  }

  const update = buildSettingUpdate(target.value, request.rawValue)
  if (!update.ok) return update.message
  const failure = save(update.value)
  if (failure) return failure
  return `${name} is now ${effectiveValueLine(target.value)}.`
}

export const call: LocalCommandCall = async args => {
  return { type: 'text', value: runHarnessCommand(args) }
}
