export const SESSION_LIMIT_NAMES = [
  'maxCostUsd',
  'maxTokens',
  'maxTurns',
  'maxToolCalls',
] as const

export type SessionLimitName = (typeof SESSION_LIMIT_NAMES)[number]

export type SessionLimits = Partial<Record<SessionLimitName, number>>

export type SessionTotals = {
  costUsd: number
  tokens: number
  turnsThisUserTurn: number
  toolCallsThisUserTurn: number
}

export type SessionLimitHit = {
  name: SessionLimitName
  limit: number
  current: number
}

export const LIMIT_WARNING_FRACTION = 0.8
export const SESSION_LIMIT_EXIT_CODE = 3
export const SESSION_LIMIT_ATTACHMENT_TYPE = 'session_limit_reached'
export const SESSION_LIMIT_RESULT_SUBTYPE = 'error_session_limit'

const LIMIT_LABELS: Record<SessionLimitName, string> = {
  maxCostUsd: 'cost limit',
  maxTokens: 'token limit',
  maxTurns: 'model request limit for one turn',
  maxToolCalls: 'tool call limit for one turn',
}

export class SessionLimitReachedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionLimitReachedError'
  }
}

export function currentValueFor(
  name: SessionLimitName,
  totals: SessionTotals,
): number {
  switch (name) {
    case 'maxCostUsd':
      return totals.costUsd
    case 'maxTokens':
      return totals.tokens
    case 'maxTurns':
      return totals.turnsThisUserTurn
    case 'maxToolCalls':
      return totals.toolCallsThisUserTurn
  }
}

function isActiveLimit(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function mergeSessionLimits(
  ...sources: Array<SessionLimits | undefined>
): SessionLimits {
  const merged: SessionLimits = {}
  for (const source of sources) {
    if (!source) continue
    for (const name of SESSION_LIMIT_NAMES) {
      if (!(name in source)) continue
      const value = source[name]
      if (isActiveLimit(value)) merged[name] = value
      else delete merged[name]
    }
  }
  return merged
}

export function findReachedLimit(
  limits: SessionLimits,
  totals: SessionTotals,
): SessionLimitHit | null {
  for (const name of SESSION_LIMIT_NAMES) {
    const limit = limits[name]
    if (!isActiveLimit(limit)) continue
    const current = currentValueFor(name, totals)
    if (current >= limit) return { name, limit, current }
  }
  return null
}

export function findNewLimitWarnings(
  limits: SessionLimits,
  totals: SessionTotals,
  alreadyWarned: ReadonlySet<SessionLimitName>,
): SessionLimitHit[] {
  const warnings: SessionLimitHit[] = []
  for (const name of SESSION_LIMIT_NAMES) {
    const limit = limits[name]
    if (!isActiveLimit(limit) || alreadyWarned.has(name)) continue
    const current = currentValueFor(name, totals)
    if (current >= limit * LIMIT_WARNING_FRACTION && current < limit) {
      warnings.push({ name, limit, current })
    }
  }
  return warnings
}

export function shouldExplainMissingPrice(
  limits: SessionLimits,
  modelHasPrice: boolean,
  alreadyExplained: boolean,
): boolean {
  return isActiveLimit(limits.maxCostUsd) && !modelHasPrice && !alreadyExplained
}

export function raisedLimitValue(limit: number, current: number): number {
  let raised = limit * 2
  while (raised <= current) raised *= 2
  return raised
}

export function formatLimitValue(
  name: SessionLimitName,
  value: number,
): string {
  if (name === 'maxCostUsd') return `$${value.toFixed(2)}`
  return Math.round(value).toLocaleString('en-US')
}

export function formatSessionTotals(totals: SessionTotals): string {
  return [
    `cost ${formatLimitValue('maxCostUsd', totals.costUsd)}`,
    `${formatLimitValue('maxTokens', totals.tokens)} tokens`,
    `${totals.turnsThisUserTurn} model requests this turn`,
    `${totals.toolCallsThisUserTurn} tool calls this turn`,
  ].join(', ')
}

export function formatLimitReached(
  hit: SessionLimitHit,
  totals: SessionTotals,
): string {
  return `Session ${LIMIT_LABELS[hit.name]} reached (sessionLimits.${hit.name} = ${formatLimitValue(hit.name, hit.limit)}). Totals: ${formatSessionTotals(totals)}.`
}

export function formatLimitWarning(hit: SessionLimitHit): string {
  return `Session ${LIMIT_LABELS[hit.name]} is at ${Math.floor((hit.current / hit.limit) * 100)} percent: ${formatLimitValue(hit.name, hit.current)} of ${formatLimitValue(hit.name, hit.limit)}.`
}

export function formatMissingPrice(model: string): string {
  return `The cost limit cannot work for ${model}: it has no price, so its cost counts as $0. Set one with /model-price <input per million> <output per million>, or use sessionLimits.maxTokens, which works without prices.`
}

export type SessionLimitFlags = {
  maxBudgetUsd?: number
  maxTurns?: number
  maxSessionTokens?: number
  maxToolCalls?: number
}

export function sessionLimitsFromFlags(
  flags: SessionLimitFlags,
  isPrintMode: boolean,
): SessionLimits {
  const limits: SessionLimits = {}
  if (isActiveLimit(flags.maxSessionTokens)) {
    limits.maxTokens = flags.maxSessionTokens
  }
  if (isActiveLimit(flags.maxToolCalls))
    limits.maxToolCalls = flags.maxToolCalls
  if (isPrintMode) return limits
  if (isActiveLimit(flags.maxBudgetUsd)) limits.maxCostUsd = flags.maxBudgetUsd
  if (isActiveLimit(flags.maxTurns)) limits.maxTurns = flags.maxTurns
  return limits
}

export function parsePositiveFlag(flagName: string, value: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${flagName} must be a number greater than 0`)
  }
  return parsed
}
