type FieldCheck = (value: unknown) => boolean

const isText: FieldCheck = value => typeof value === 'string'
const isFlag: FieldCheck = value => typeof value === 'boolean'
const isCount: FieldCheck = value =>
  Number.isSafeInteger(value) && Number(value) >= 0
const isHash: FieldCheck = value => /^[0-9a-f]{64}$/.test(String(value))
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const orNull =
  (check: FieldCheck): FieldCheck =>
  value =>
    value === null || check(value)

const oneOf =
  (...choices: string[]): FieldCheck =>
  value =>
    choices.includes(String(value))

const listOf =
  (fields: Record<string, FieldCheck>): FieldCheck =>
  value =>
    Array.isArray(value) &&
    value.every(
      item => isRecord(item) && findFieldProblems(item, fields).length === 0,
    )

export const STATUS_BY_STOP_CODE: Record<string, string> = {
  finished: 'done',
  needs_person: 'needs_you',
  stuck: 'failed',
  out_of_budget: 'failed',
  refused: 'failed',
  model_down: 'failed',
  context_full: 'failed',
  interrupted: 'stopped',
  internal_error: 'failed',
}

const TOKEN_FIELDS = {
  input_tokens: orNull(isCount),
  output_tokens: orNull(isCount),
  cache_read_tokens: orNull(isCount),
  cache_write_tokens: orNull(isCount),
}

const isErrorKind = oneOf(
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
)

const isKnowledge = oneOf('known', 'partial', 'unknown')

export const ENVELOPE_FIELDS: Record<string, FieldCheck> = {
  v: value => value === 2,
  seq: isCount,
  type: isText,
  at: value => typeof value === 'number' && value >= 0,
  job_id: isText,
  attempt: isCount,
}

export const EVENT_FIELDS: Record<string, Record<string, FieldCheck>> = {
  start: {
    ccz_version: isText,
    managed: isFlag,
    model: isText,
    effort: orNull(isText),
    agent_id: orNull(isText),
    agent_version: orNull(isText),
    agent_did: orNull(isText),
    grant_valid: orNull(isFlag),
    grant_problem: orNull(isText),
    limits: orNull(isRecord),
  },
  prompt_parts: {
    parts: listOf({
      kind: oneOf('section', 'tool', 'memory', 'message'),
      name: isText,
      tokens: isCount,
    }),
    total_tokens: isCount,
    method: oneOf('server', 'estimated'),
  },
  request: {
    request_id: isText,
    purpose: oneOf('main', 'helper', 'summary', 'safety', 'other'),
    agent: orNull(isText),
    model_asked: isText,
    model_answered: orNull(isText),
    model_differs: orNull(isFlag),
    ok: isFlag,
    error_kind: orNull(isErrorKind),
    ...TOKEN_FIELDS,
    cost_micros: orNull(isCount),
    cost_status: oneOf('known', 'unknown'),
    duration_ms: isCount,
  },
  turn: { index: isCount },
  tool: {
    call_id: isText,
    agent: orNull(isText),
    name: isText,
    ok: isFlag,
    error: orNull(isText),
    duration_ms: isCount,
    input_hash: isHash,
    output_hash: isHash,
  },
  grant: {
    call_id: isText,
    kind: isText,
    target: isText,
    decision: oneOf('allow', 'deny', 'log'),
    source: oneOf('grant', 'question'),
    tool: isText,
  },
  question: {
    question_id: isHash,
    kind: isText,
    target: isText,
    outcome: oneOf('allowed', 'refused', 'no_answer', 'bad_answer'),
    waited_ms: isCount,
  },
  sentinel: {
    pattern: isText,
    on: isText,
    severity: isText,
    action: isText,
    tool: orNull(isText),
    path: orNull(isText),
  },
  sentinel_pattern_error: { pattern: isText, problem: isText },
  claims: {
    claims: listOf({
      claim: isText,
      verdict: oneOf('supported', 'contradicted', 'no_evidence', 'out_of_date'),
      commands: value => Array.isArray(value) && value.every(isText),
    }),
  },
  final: {
    status: oneOf('done', 'needs_you', 'failed', 'stopped'),
    stop_code: value => Object.hasOwn(STATUS_BY_STOP_CODE, String(value)),
    stop_detail: orNull(isText),
    turns: isCount,
    requests: isCount,
    ...TOKEN_FIELDS,
    tokens_status: isKnowledge,
    cost_micros: orNull(isCount),
    cost_status: isKnowledge,
    limit_overrun_tokens: isCount,
    tool_calls: isCount,
    tool_errors: isCount,
    blocked: isCount,
    handover_written: isFlag,
    summary: isText,
  },
}

export function findFieldProblems(
  value: Record<string, unknown>,
  fields: Record<string, FieldCheck>,
): string[] {
  const wrong = Object.keys(fields).filter(
    name => !Object.hasOwn(value, name) || !fields[name]!(value[name]),
  )
  const extra = Object.keys(value).filter(name => !Object.hasOwn(fields, name))
  return [
    ...wrong.map(name => `${name} is missing or wrong`),
    ...extra.map(name => `${name} is not in the contract`),
  ]
}
