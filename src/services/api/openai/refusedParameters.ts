import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { logForDebugging } from '../../../utils/debug.js'
import { getClaudeConfigHomeDir } from '../../../utils/envUtils.js'
import { safeParseJSON } from '../../../utils/json.js'
import { jsonStringify } from '../../../utils/slowOperations.js'

export const REFUSAL_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000

const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const
type ReasoningEffort = (typeof REASONING_EFFORTS)[number]

export type RefusedParameters = {
  refusedAt: number
  effort?: ReasoningEffort | null
  thinkingOff?: true
}

type RefusalPatch = Omit<RefusedParameters, 'refusedAt'>
type RefusalsByServerAndModel = Record<string, RefusedParameters>

export function refusalKey(baseUrl: string, model: string): string {
  return `${baseUrl.replace(/\/+$/, '')}\n${model}`
}

function toRefusedParameters(
  value: unknown,
  now: number,
): RefusedParameters | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { refusedAt, effort, thinkingOff } = value as Record<string, unknown>
  if (typeof refusedAt !== 'number' || !Number.isFinite(refusedAt))
    return undefined
  if (refusedAt > now || now - refusedAt >= REFUSAL_LIFETIME_MS)
    return undefined
  const entry: RefusedParameters = { refusedAt }
  if (effort === null) entry.effort = null
  if (REASONING_EFFORTS.includes(effort as ReasoningEffort))
    entry.effort = effort as ReasoningEffort
  if (thinkingOff === true) entry.thinkingOff = true
  return entry
}

export function readRefusedParameters(
  path: string,
  now: number = Date.now(),
): RefusalsByServerAndModel {
  let raw: string
  try {
    raw = readFileSync(path, 'utf-8')
  } catch {
    return {}
  }
  const parsed = safeParseJSON(raw, false) as { entries?: unknown } | null
  const entries = parsed?.entries
  if (!entries || typeof entries !== 'object') return {}
  const fresh: RefusalsByServerAndModel = {}
  for (const [key, value] of Object.entries(entries)) {
    const entry = toRefusedParameters(value, now)
    if (entry) fresh[key] = entry
  }
  return fresh
}

export function writeRefusedParameters(
  path: string,
  key: string,
  patch: RefusalPatch,
  now: number = Date.now(),
): RefusalsByServerAndModel {
  const entries = readRefusedParameters(path, now)
  entries[key] = { ...entries[key], ...patch, refusedAt: now }
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, jsonStringify({ entries }), {
      encoding: 'utf-8',
      mode: 0o600,
    })
  } catch (error) {
    logForDebugging(
      `[refusedParameters] could not save ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { level: 'warn' },
    )
  }
  return entries
}

function savedRefusalsPath(): string | undefined {
  if (process.env.NODE_ENV === 'test') return undefined
  return join(getClaudeConfigHomeDir(), 'cache', 'refused-parameters.json')
}

let refusals: RefusalsByServerAndModel | undefined

function loadedRefusals(): RefusalsByServerAndModel {
  if (refusals) return refusals
  const path = savedRefusalsPath()
  refusals = path ? readRefusedParameters(path) : {}
  return refusals
}

export function getRefusedParameters(
  baseUrl: string,
  model: string,
): RefusedParameters | undefined {
  return loadedRefusals()[refusalKey(baseUrl, model)]
}

export function rememberRefusedParameters(
  baseUrl: string,
  model: string,
  patch: RefusalPatch,
): void {
  const key = refusalKey(baseUrl, model)
  const path = savedRefusalsPath()
  const current = loadedRefusals()
  current[key] = { ...current[key], ...patch, refusedAt: Date.now() }
  if (path) writeRefusedParameters(path, key, patch)
}

export function _resetRefusedParametersForTests(): void {
  refusals = {}
}
