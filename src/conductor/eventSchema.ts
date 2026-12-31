import { createHash } from 'crypto'
import { toJSONSchema, z } from 'zod/v4'

export const EVENTS_FORMAT_VERSION = 2

export const STOP_CODES = [
  'finished',
  'needs_person',
  'stuck',
  'out_of_budget',
  'refused',
  'model_down',
  'context_full',
  'interrupted',
  'internal_error',
] as const

export const FINAL_STATUSES = [
  'done',
  'needs_you',
  'failed',
  'stopped',
] as const

export const REQUEST_PURPOSES = [
  'main',
  'helper',
  'summary',
  'safety',
  'other',
] as const

export const REQUEST_ERROR_KINDS = [
  'connection_failed',
  'timeout',
  'overloaded',
  'rate_limited',
  'auth',
  'model_not_found',
  'prompt_too_long',
  'cut_off',
  'bad_response',
  'aborted',
  'other',
] as const

const text = z.string()
const textOrNull = z.string().nullable()
const count = z.number().int().nonnegative()
const countOrNull = count.nullable()
const milliseconds = z.number().nonnegative()
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)

const tokenFields = {
  input_tokens: countOrNull,
  output_tokens: countOrNull,
  cache_read_tokens: countOrNull,
  cache_write_tokens: countOrNull,
}

const eventFields = {
  start: z.strictObject({
    ccz_version: text,
    managed: z.boolean(),
    model: textOrNull,
    effort: textOrNull,
    agent_id: textOrNull,
    agent_version: textOrNull,
    agent_did: textOrNull,
    grant_valid: z.boolean(),
    grant_problem: textOrNull,
    limits: z.strictObject({ max_total_tokens: countOrNull }).nullable(),
  }),
  prompt_parts: z.strictObject({
    parts: z.array(
      z.strictObject({
        kind: z.enum(['section', 'tool', 'memory', 'message']),
        name: text,
        tokens: count,
      }),
    ),
    total_tokens: count,
    method: z.enum(['server', 'estimated']),
  }),
  request: z.strictObject({
    request_id: text,
    purpose: z.enum(REQUEST_PURPOSES),
    agent: textOrNull,
    model_asked: text,
    model_answered: textOrNull,
    model_differs: z.boolean().nullable(),
    ok: z.boolean(),
    error_kind: z.enum(REQUEST_ERROR_KINDS).nullable(),
    ...tokenFields,
    cost_micros: countOrNull,
    cost_status: z.enum(['known', 'unknown']),
    duration_ms: milliseconds,
  }),
  turn: z.strictObject({ index: count }),
  tool: z.strictObject({
    call_id: text,
    agent: textOrNull,
    name: text,
    ok: z.boolean(),
    error: textOrNull,
    duration_ms: milliseconds,
    input_hash: sha256Hex,
    output_hash: sha256Hex,
  }),
  grant: z.strictObject({
    call_id: text,
    kind: text,
    target: text,
    decision: z.enum(['allow', 'deny', 'log']),
    source: z.enum(['grant', 'question']),
    tool: text,
  }),
  question: z.strictObject({
    question_id: text,
    kind: text,
    target: text,
    outcome: z.enum(['allowed', 'refused', 'no_answer', 'bad_answer']),
    waited_ms: milliseconds,
  }),
  sentinel: z.strictObject({
    pattern: text,
    on: z.enum(['edit', 'command', 'read']),
    severity: text,
    action: z.enum(['block', 'warn', 'record']),
    tool: text,
    path: textOrNull,
  }),
  sentinel_pattern_error: z.strictObject({ pattern: text, problem: text }),
  claims: z.strictObject({
    claims: z.array(
      z.strictObject({
        claim: text,
        verdict: z.enum([
          'supported',
          'contradicted',
          'no_evidence',
          'out_of_date',
        ]),
        commands: z.array(text),
      }),
    ),
  }),
  final: z.strictObject({
    status: z.enum(FINAL_STATUSES),
    stop_code: z.enum(STOP_CODES),
    stop_detail: textOrNull,
    turns: count,
    requests: count,
    ...tokenFields,
    tokens_status: z.enum(['known', 'partial', 'unknown']),
    cost_micros: countOrNull,
    cost_status: z.enum(['known', 'partial', 'unknown']),
    limit_overrun_tokens: count,
    tool_calls: count,
    tool_errors: count,
    blocked: count,
    handover_written: z.boolean(),
    summary: text,
  }),
}

export type ConductorEventType = keyof typeof eventFields
export type ConductorEventFields<T extends ConductorEventType> = z.infer<
  (typeof eventFields)[T]
>
export type StopCode = (typeof STOP_CODES)[number]
export type FinalStatus = (typeof FINAL_STATUSES)[number]
export type RequestPurpose = (typeof REQUEST_PURPOSES)[number]
export type RequestErrorKind = (typeof REQUEST_ERROR_KINDS)[number]

export const CONDUCTOR_EVENT_TYPES = Object.keys(
  eventFields,
) as ConductorEventType[]

function eventSchemaOf(type: ConductorEventType) {
  return z.strictObject({
    v: z.literal(EVENTS_FORMAT_VERSION),
    seq: z.number().int().positive(),
    type: z.literal(type),
    at: z.number(),
    job_id: text,
    attempt: z.number().int(),
    ...eventFields[type].shape,
  })
}

type EventSchema = ReturnType<typeof eventSchemaOf>

const eventSchemas = CONDUCTOR_EVENT_TYPES.map(eventSchemaOf)

export const conductorLineSchema = z.strictObject({
  type: z.literal('conductor'),
  event: z.discriminatedUnion(
    'type',
    eventSchemas as [EventSchema, ...EventSchema[]],
  ),
})

export function buildEventsJsonSchema(): Record<string, unknown> {
  return {
    ...toJSONSchema(conductorLineSchema),
    title: `Conductor events version ${EVENTS_FORMAT_VERSION}`,
  }
}

export function fingerprintOf(schema: unknown): string {
  return createHash('sha256').update(JSON.stringify(schema)).digest('hex')
}
