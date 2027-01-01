import { createHash } from 'crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod/v4'
import { getClaudeConfigHomeDir } from '../envUtils.js'
import { safeParseJSON } from '../json.js'

export const COMPLETION_CHECK_NAMES = [
  'evidence',
  'intentNudge',
  'finalCheck',
] as const
export const PROBE_NAMES = [
  'nativeToolCall',
  'forcedToolChoice',
  'jsonSchemaOutput',
  'reasoningEffort',
  'reasoningContent',
] as const

const DEFAULT_OPENAI_SERVER = 'https://api.openai.com/v1'
const SLUG_MAX_CHARS = 40
const HASH_CHARS = 12

const observationSchema = z.object({
  answer: z.enum(['yes', 'no', 'unknown']),
  probedAt: z.string(),
})

const modelProfileSchema = z.object({
  server: z.string().min(1),
  model: z.string().min(1),
  declared: z
    .object({
      contextWindow: z.number().positive().optional(),
      maxOutput: z.number().positive().optional(),
      readAt: z.string().optional(),
    })
    .default({}),
  observed: z
    .object({
      nativeToolCall: observationSchema.optional(),
      forcedToolChoice: observationSchema.optional(),
      jsonSchemaOutput: observationSchema.optional(),
      reasoningEffort: observationSchema.optional(),
      reasoningContent: observationSchema.optional(),
      firstRequestSeconds: z
        .object({ seconds: z.number().nullable(), probedAt: z.string() })
        .optional(),
    })
    .default({}),
  measured: z
    .array(
      z.object({
        taskSet: z.string().min(1),
        passes: z.number().int().nonnegative(),
        runs: z.number().int().positive(),
        passRate: z.number().min(0).max(1),
        build: z.string(),
        measuredAt: z.string(),
      }),
    )
    .default([]),
  chosen: z
    .object({
      promptStyle: z.enum(['lean', 'full']).optional(),
      completionChecks: z.array(z.enum(COMPLETION_CHECK_NAMES)).optional(),
    })
    .default({}),
})

export type ModelProfile = z.infer<typeof modelProfileSchema>
export type ProbeName = (typeof PROBE_NAMES)[number]
export type ProbeAnswer = z.infer<typeof observationSchema>['answer']
export type CompletionCheckName = (typeof COMPLETION_CHECK_NAMES)[number]
export type PromptStyle = 'lean' | 'full'
export type ProfileTarget = { server: string; model: string }
export type MeasuredResult = ProfileTarget & {
  taskSet: string
  passes: number
  runs: number
  build: string
}

export function profileServerAddress(baseUrl: string): string {
  try {
    const url = new URL(baseUrl)
    return `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, '')
  } catch {
    return baseUrl
      .replace(/[?#].*$/, '')
      .replace(/^.*@/, '')
      .replace(/\/+$/, '')
  }
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, SLUG_MAX_CHARS) || 'unnamed'
  )
}

function hostOf(server: string): string {
  try {
    return new URL(server).host
  } catch {
    return server
  }
}

export function modelProfileFileName(target: ProfileTarget): string {
  const server = profileServerAddress(target.server)
  const hash = createHash('sha256')
    .update(`${server}\n${target.model}`)
    .digest('hex')
    .slice(0, HASH_CHARS)
  return `${slug(hostOf(server))}_${slug(target.model)}_${hash}.json`
}

export function modelProfilePath(
  directory: string,
  target: ProfileTarget,
): string {
  return join(directory, modelProfileFileName(target))
}

export function emptyModelProfile(target: ProfileTarget): ModelProfile {
  return {
    server: profileServerAddress(target.server),
    model: target.model,
    declared: {},
    observed: {},
    measured: [],
    chosen: {},
  }
}

export function parseModelProfile(raw: string): ModelProfile | undefined {
  const parsed = modelProfileSchema.safeParse(safeParseJSON(raw, false))
  return parsed.success ? parsed.data : undefined
}

export function readModelProfile(
  directory: string,
  target: ProfileTarget,
): ModelProfile | undefined {
  try {
    return parseModelProfile(
      readFileSync(modelProfilePath(directory, target), 'utf-8'),
    )
  } catch {
    return undefined
  }
}

export function writeModelProfile(
  directory: string,
  profile: ModelProfile,
): string {
  const clean = modelProfileSchema.parse({
    ...profile,
    server: profileServerAddress(profile.server),
  })
  const path = modelProfilePath(directory, clean)
  const temporaryPath = `${path}.${process.pid}.tmp`
  mkdirSync(directory, { recursive: true })
  writeFileSync(temporaryPath, `${JSON.stringify(clean, null, 2)}\n`, {
    encoding: 'utf-8',
    mode: 0o600,
  })
  renameSync(temporaryPath, path)
  loadedProfiles.delete(path)
  return path
}

export function updateModelProfile(
  directory: string,
  target: ProfileTarget,
  change: (profile: ModelProfile) => ModelProfile,
): { profile: ModelProfile; path: string } {
  const profile = change(
    readModelProfile(directory, target) ?? emptyModelProfile(target),
  )
  return { profile, path: writeModelProfile(directory, profile) }
}

export function modelProfilesDirectory(): string {
  return join(getClaudeConfigHomeDir(), 'model-profiles')
}

export function recordMeasuredResult(
  result: MeasuredResult,
  directory: string = modelProfilesDirectory(),
  now: Date = new Date(),
): string {
  const { taskSet, passes, runs, build } = result
  if (!Number.isInteger(runs) || runs <= 0)
    throw new Error('runs must be a whole number above zero')
  if (!Number.isInteger(passes) || passes < 0 || passes > runs)
    throw new Error('passes must be a whole number from 0 to runs')
  const entry = {
    taskSet,
    passes,
    runs,
    passRate: passes / runs,
    build,
    measuredAt: now.toISOString(),
  }
  return updateModelProfile(directory, result, profile => ({
    ...profile,
    measured: [
      ...profile.measured.filter(
        other => other.taskSet !== taskSet || other.build !== build,
      ),
      entry,
    ],
  })).path
}

export function currentProfileTarget(
  env: Record<string, string | undefined> = process.env,
  flagModel?: string,
): ProfileTarget | undefined {
  const model = flagModel || env.OPENAI_MODEL
  if (!model || env.OPENAI_AUTH_MODE) return undefined
  return { server: env.OPENAI_BASE_URL || DEFAULT_OPENAI_SERVER, model }
}

const loadedProfiles = new Map<string, ModelProfile | undefined>()

export function currentModelProfile(): ModelProfile | undefined {
  if (process.env.NODE_ENV === 'test') return undefined
  const target = currentProfileTarget()
  if (!target) return undefined
  const directory = modelProfilesDirectory()
  const path = modelProfilePath(directory, target)
  if (!loadedProfiles.has(path))
    loadedProfiles.set(path, readModelProfile(directory, target))
  return loadedProfiles.get(path)
}
