import { SettingsSchema } from '../../utils/settings/types.js'
import {
  HARNESS_SETTINGS,
  type HarnessSettingDescriptor,
  REFUSED_SETTING_GUIDANCE,
} from './descriptors.js'

export type HarnessRequest =
  | { action: 'show' }
  | { action: 'set'; name: string; rawValue: string }
  | { action: 'reset'; name: string }
  | { action: 'invalid'; message: string }

export type HarnessTarget = {
  descriptor: HarnessSettingDescriptor
  path: string[]
}

export type HarnessResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string }

type SettingsRecord = Record<string, unknown>

export const HARNESS_USAGE = `Usage:
  /harness                       show every harness setting
  /harness set <name> <value>    change one in your user settings
  /harness reset <name>          remove it so the default applies
Examples:
  /harness set maxSubagentDepth 2
  /harness set completionChecks.evidence true
  /harness set postEditChecks.test "bun test"
  /harness set toolResultMaxChars.Grep 20000`

const TRUE_WORDS = new Set(['true', 'on', 'yes'])
const FALSE_WORDS = new Set(['false', 'off', 'no'])
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function parseHarnessArgs(args: string): HarnessRequest {
  const trimmed = args.trim()
  if (!trimmed || trimmed === 'show' || trimmed === 'list') {
    return { action: 'show' }
  }
  const [, verb = '', name = '', rest = ''] =
    /^(\S+)(?:\s+(\S+))?(?:\s+([\s\S]+))?$/.exec(trimmed) ?? []
  if (verb === 'reset' && name && !rest) return { action: 'reset', name }
  if (verb === 'set' && name && rest) {
    return { action: 'set', name, rawValue: stripQuotes(rest.trim()) }
  }
  return { action: 'invalid', message: HARNESS_USAGE }
}

export function findHarnessTarget(name: string): HarnessResult<HarnessTarget> {
  const path = name.split('.')
  const refusal = REFUSED_SETTING_GUIDANCE[path[0] ?? '']
  if (refusal) {
    return {
      ok: false,
      message: `/harness does not change ${path[0]}. ${refusal}`,
    }
  }
  const exact = HARNESS_SETTINGS.find(descriptor => descriptor.name === name)
  if (exact && exact.type !== 'numberMap') {
    return { ok: true, value: { descriptor: exact, path } }
  }
  const map = HARNESS_SETTINGS.find(
    descriptor =>
      descriptor.type === 'numberMap' && descriptor.name === path[0],
  )
  if (map && path.length === 1) {
    return {
      ok: false,
      message: `${map.name} holds one value per tool. Name the tool: ${map.name}.<tool name>.`,
    }
  }
  if (map) {
    return {
      ok: true,
      value: { descriptor: map, path: [map.name, path.slice(1).join('.')] },
    }
  }
  const children = HARNESS_SETTINGS.filter(
    descriptor => descriptor.path[0] === name,
  ).map(descriptor => descriptor.name)
  if (children.length > 0) {
    return {
      ok: false,
      message: `${name} has several parts. Use one of: ${children.join(', ')}.`,
    }
  }
  return {
    ok: false,
    message: `${name} is not a harness setting. Run /harness to see the list.`,
  }
}

export function buildSettingUpdate(
  target: HarnessTarget,
  rawValue: string,
): HarnessResult<SettingsRecord> {
  const parsed = parseValue(target.descriptor, rawValue)
  if (!parsed.ok) return parsed
  const update = nest(target.path, parsed.value)
  const topKey = target.path[0] as string
  const problem = schemaProblem(topKey, update[topKey])
  if (problem) {
    return {
      ok: false,
      message: `${target.path.join('.')} cannot be ${rawValue}: ${problem}`,
    }
  }
  return { ok: true, value: update }
}

export function buildSettingReset(target: HarnessTarget): SettingsRecord {
  return nest(target.path, undefined)
}

export function readSettingValue(
  settings: SettingsRecord | null | undefined,
  path: string[],
): unknown {
  let current: unknown = settings
  for (const key of path) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as SettingsRecord)[key]
  }
  return current
}

export function formatSettingValue(value: unknown): string {
  if (value === undefined || value === null) return 'not set'
  if (Array.isArray(value)) return value.join(', ') || 'empty'
  if (typeof value === 'object') {
    const entries = Object.entries(value as SettingsRecord)
    return (
      entries.map(([key, entry]) => `${key}=${entry}`).join(', ') || 'empty'
    )
  }
  return String(value)
}

export function formatHarnessTable(
  settings: SettingsRecord | null | undefined,
): string {
  const rows = HARNESS_SETTINGS.map(descriptor => ({
    name: descriptor.name,
    value: formatSettingValue(readSettingValue(settings, descriptor.path)),
    defaultLabel: descriptor.defaultLabel,
    description: descriptor.description,
  }))
  const nameWidth = widest(
    rows.map(row => row.name),
    'Setting',
  )
  const valueWidth = widest(
    rows.map(row => row.value),
    'Value',
  )
  const defaultWidth = widest(
    rows.map(row => row.defaultLabel),
    'Default',
  )
  const line = (name: string, value: string, fallback: string, text: string) =>
    `${name.padEnd(nameWidth)}  ${value.padEnd(valueWidth)}  ${fallback.padEnd(defaultWidth)}  ${text}`
  return [
    line('Setting', 'Value', 'Default', 'What it does'),
    ...rows.map(row =>
      line(row.name, row.value, row.defaultLabel, row.description),
    ),
    '',
    HARNESS_USAGE,
  ].join('\n')
}

function parseValue(
  descriptor: HarnessSettingDescriptor,
  rawValue: string,
): HarnessResult<unknown> {
  const fail = (expected: string): HarnessResult<unknown> => ({
    ok: false,
    message: `${descriptor.name} needs ${expected}. Got: ${rawValue}`,
  })
  switch (descriptor.type) {
    case 'number':
    case 'numberMap': {
      const digits = rawValue.replace(/[_,]/g, '')
      return /^\d+$/.test(digits)
        ? { ok: true, value: Number(digits) }
        : fail('a whole number above zero')
    }
    case 'boolean': {
      const word = rawValue.toLowerCase()
      if (TRUE_WORDS.has(word)) return { ok: true, value: true }
      if (FALSE_WORDS.has(word)) return { ok: true, value: false }
      return fail('true or false')
    }
    case 'choice':
      return descriptor.choices?.includes(rawValue)
        ? { ok: true, value: rawValue }
        : fail(`one of ${descriptor.choices?.join(', ')}`)
    case 'stringList': {
      const names = rawValue.split(/[,\s]+/).filter(Boolean)
      return names.every(name => ENV_NAME_PATTERN.test(name))
        ? { ok: true, value: names }
        : fail('variable names separated by commas')
    }
    case 'string':
      return rawValue ? { ok: true, value: rawValue } : fail('some text')
  }
}

function schemaProblem(topKey: string, value: unknown): string | undefined {
  const shape = SettingsSchema().shape as Record<
    string,
    {
      safeParse: (input: unknown) => {
        success: boolean
        data?: unknown
        error?: { issues: { message: string }[] }
      }
    }
  >
  const fieldSchema = shape[topKey]
  if (!fieldSchema) return 'the settings schema has no such field'
  const result = fieldSchema.safeParse(value)
  if (!result.success) {
    return result.error?.issues.map(issue => issue.message).join('; ')
  }
  return result.data === undefined ? 'the value is not allowed' : undefined
}

function nest(path: string[], leaf: unknown): SettingsRecord {
  return path.reduceRight<unknown>(
    (inner, key) => ({ [key]: inner }),
    leaf,
  ) as SettingsRecord
}

function stripQuotes(text: string): string {
  const quoted = /^(["'])([\s\S]*)\1$/.exec(text)
  return quoted ? (quoted[2] as string) : text
}

function widest(values: string[], header: string): number {
  return Math.max(header.length, ...values.map(value => value.length))
}
