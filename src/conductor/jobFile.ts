import { readFileSync } from 'fs'
import { z } from 'zod/v4'
import { PROMPT_SECTIONS } from './promptSections.js'

export const SUPPORTED_JOB_VERSION = 2

const optionalText = z.string().nullish()
const optionalTextList = z.array(z.string()).nullish()
const wholeNumber = z.number().int().nonnegative()

const agentSchema = z.object({
  id: optionalText,
  did: optionalText,
  version: optionalText,
  system_prompt: optionalText,
  lessons: optionalTextList,
  tools: optionalTextList,
  model: optionalText,
  effort: optionalText,
})

const grantSchema = z.object({
  token: optionalText,
  public_key: optionalText,
  mode: z.enum(['enforce', 'log']).nullish(),
  gated: optionalTextList,
})

const sentinelPatternSchema = z.object({
  id: z.string(),
  on: z.enum(['edit', 'command', 'read']),
  path: optionalText,
  match: z.string(),
  severity: optionalText,
})

const sentinelSchema = z.object({
  mode: z.enum(['hold', 'watch', 'off']).nullish(),
  patterns: z.array(sentinelPatternSchema).nullish(),
})

const limitsSchema = z.object({
  max_total_tokens: z.number().int().positive().nullish(),
})

const modelPriceSchema = z.object({
  input_micros_per_million: wholeNumber,
  output_micros_per_million: wholeNumber,
  cache_read_micros_per_million: wholeNumber.nullish(),
  cache_write_micros_per_million: wholeNumber.nullish(),
})

const permissionSchema = z.object({
  dir: z.string().min(1),
  public_key: z.string().min(1),
  wait_seconds: z.number().positive(),
})

const promptSchema = z.object({
  sections: z
    .array(z.enum(PROMPT_SECTIONS, { error: 'unknown section name' }))
    .nullish(),
})

function absentAsNull<T extends z.ZodType>(schema: T) {
  return schema.nullish().transform(value => value ?? null)
}

const jobSchema = z.object({
  version: z.literal(SUPPORTED_JOB_VERSION),
  job_id: z.string().min(1),
  attempt: z.number().int(),
  events_path: z.string().min(1),
  state_dir: absentAsNull(z.string().min(1)),
  agent: absentAsNull(agentSchema),
  grant: absentAsNull(grantSchema),
  sentinel: absentAsNull(sentinelSchema),
  limits: absentAsNull(limitsSchema),
  pricing: absentAsNull(z.record(z.string(), modelPriceSchema)),
  permission: absentAsNull(permissionSchema),
  handover_in: absentAsNull(z.string().min(1)),
  handover_out: absentAsNull(z.string().min(1)),
  prompt: absentAsNull(promptSchema),
  mcp_servers: absentAsNull(
    z.record(z.string(), z.record(z.string(), z.unknown())),
  ),
})

export type ConductorJob = z.infer<typeof jobSchema>
export type SentinelPatternConfig = z.infer<typeof sentinelPatternSchema>
export type ConductorSentinelConfig = z.infer<typeof sentinelSchema>
export type ConductorModelPrice = z.infer<typeof modelPriceSchema>
export type ConductorPricing = Record<string, ConductorModelPrice>

export class ConductorJobError extends Error {}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new ConductorJobError('job file is not valid JSON')
  }
}

function describeIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'job file is not valid'
  if (issue.path.length === 0) return 'job file must hold a JSON object'
  const field = issue.path.map(String).join('.')
  if (field === 'version') {
    return `job file version must be ${SUPPORTED_JOB_VERSION}`
  }
  return `field "${field}": ${issue.message}`
}

export function parseConductorJob(
  raw: string,
  options: { managed?: boolean } = {},
): ConductorJob {
  const parsed = jobSchema.safeParse(parseJson(raw))
  if (!parsed.success) {
    throw new ConductorJobError(describeIssue(parsed.error))
  }
  if (options.managed && !parsed.data.state_dir) {
    throw new ConductorJobError('field "state_dir" is required with --managed')
  }
  return parsed.data
}

export function readConductorJobFile(
  path: string | undefined,
  options: { managed?: boolean } = {},
): ConductorJob {
  if (!path) {
    throw new ConductorJobError('CCZ_CONDUCTOR_JOB is not set')
  }
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    throw new ConductorJobError(`cannot read job file ${path}`)
  }
  return parseConductorJob(raw, options)
}
