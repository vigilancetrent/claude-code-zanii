import { readFileSync } from 'fs'

export const SUPPORTED_JOB_VERSION = 1

export type ConductorAgent = {
  id?: string | null
  did?: string | null
  version?: string | null
  system_prompt?: string | null
  lessons?: string[] | null
  tools?: string[] | null
  model?: string | null
  effort?: string | null
}

export type ConductorGrantConfig = {
  token?: string | null
  public_key?: string | null
  mode?: 'enforce' | 'log' | null
  gated?: string[] | null
}

export type SentinelPatternConfig = {
  id: string
  on: 'edit' | 'command' | 'read'
  path?: string | null
  match: string
  severity?: string | null
}

export type ConductorSentinelConfig = {
  mode?: 'hold' | 'watch' | 'off' | null
  patterns?: SentinelPatternConfig[] | null
}

export type ConductorJob = {
  version: 1
  job_id: string
  attempt: number | null
  events_path: string
  agent: ConductorAgent | null
  grant: ConductorGrantConfig | null
  sentinel: ConductorSentinelConfig | null
}

export class ConductorJobError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function optionalRecord(
  source: Record<string, unknown>,
  field: string,
): Record<string, unknown> | null {
  const value = source[field]
  if (value === undefined || value === null) return null
  if (!isRecord(value)) {
    throw new ConductorJobError(`field "${field}" must be an object`)
  }
  return value
}

function requireNonEmptyString(
  source: Record<string, unknown>,
  field: string,
): string {
  const value = source[field]
  if (typeof value !== 'string' || value.length === 0) {
    throw new ConductorJobError(`field "${field}" must be a non-empty string`)
  }
  return value
}

function validateStringLists(
  section: Record<string, unknown>,
  sectionName: string,
  fields: string[],
): void {
  for (const field of fields) {
    const value = section[field]
    if (value === undefined || value === null) continue
    if (!isStringArray(value)) {
      throw new ConductorJobError(
        `field "${sectionName}.${field}" must be a list of strings`,
      )
    }
  }
}

function validateSentinelPatterns(sentinel: Record<string, unknown>): void {
  const patterns = sentinel.patterns
  if (patterns === undefined || patterns === null) return
  if (!Array.isArray(patterns)) {
    throw new ConductorJobError('field "sentinel.patterns" must be a list')
  }
  for (const pattern of patterns) {
    if (
      !isRecord(pattern) ||
      typeof pattern.id !== 'string' ||
      typeof pattern.match !== 'string' ||
      !['edit', 'command', 'read'].includes(pattern.on as string)
    ) {
      throw new ConductorJobError(
        'each sentinel pattern needs "id", "on" (edit, command or read) and "match"',
      )
    }
  }
}

export function parseConductorJob(raw: string): ConductorJob {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ConductorJobError('job file is not valid JSON')
  }
  if (!isRecord(parsed)) {
    throw new ConductorJobError('job file must hold a JSON object')
  }
  if (parsed.version !== SUPPORTED_JOB_VERSION) {
    throw new ConductorJobError(
      `job file version must be ${SUPPORTED_JOB_VERSION}`,
    )
  }
  const jobId = requireNonEmptyString(parsed, 'job_id')
  const eventsPath = requireNonEmptyString(parsed, 'events_path')
  const attempt = parsed.attempt
  if (attempt !== undefined && attempt !== null && !Number.isInteger(attempt)) {
    throw new ConductorJobError('field "attempt" must be an integer')
  }
  const agent = optionalRecord(parsed, 'agent')
  const grant = optionalRecord(parsed, 'grant')
  const sentinel = optionalRecord(parsed, 'sentinel')
  if (agent) validateStringLists(agent, 'agent', ['lessons', 'tools'])
  if (grant) validateStringLists(grant, 'grant', ['gated'])
  if (sentinel) validateSentinelPatterns(sentinel)
  return {
    version: SUPPORTED_JOB_VERSION,
    job_id: jobId,
    attempt: (attempt as number | undefined) ?? null,
    events_path: eventsPath,
    agent: agent as ConductorAgent | null,
    grant: grant as ConductorGrantConfig | null,
    sentinel: sentinel as ConductorSentinelConfig | null,
  }
}

export function readConductorJobFile(path: string | undefined): ConductorJob {
  if (!path) {
    throw new ConductorJobError('CCZ_CONDUCTOR_JOB is not set')
  }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    throw new ConductorJobError(`cannot read job file ${path}`)
  }
  return parseConductorJob(raw)
}
