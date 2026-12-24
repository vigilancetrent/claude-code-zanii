export const DEFAULT_IDLE_COMPACT_ENABLED = true
export const DEFAULT_IDLE_COMPACT_SECONDS = 120
export const DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION = 0.7

export type IdleCompactSettings = {
  enabled?: boolean
  idleSeconds?: number
  minUsageFraction?: number
}

export type IdleCompactConfig = {
  enabled: boolean
  idleMs: number
  minUsageFraction: number
}

export type IdleCompactState = {
  config: IdleCompactConfig
  autoCompactEnabled: boolean
  isTurnRunning: boolean
  isCompacting: boolean
  hasDraftInput: boolean
  alreadyAttempted: boolean
  idleSince: number
  tokenCount: number
  autoCompactThreshold: number
}

export function resolveIdleCompactConfig(
  settings: IdleCompactSettings | undefined,
): IdleCompactConfig {
  const idleSeconds = settings?.idleSeconds ?? DEFAULT_IDLE_COMPACT_SECONDS
  const fraction =
    settings?.minUsageFraction ?? DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION
  return {
    enabled: settings?.enabled ?? DEFAULT_IDLE_COMPACT_ENABLED,
    idleMs:
      idleSeconds > 0
        ? idleSeconds * 1000
        : DEFAULT_IDLE_COMPACT_SECONDS * 1000,
    minUsageFraction:
      fraction > 0 && fraction <= 1
        ? fraction
        : DEFAULT_IDLE_COMPACT_MIN_USAGE_FRACTION,
  }
}

export function shouldIdleCompact(
  state: IdleCompactState,
  now: number,
): boolean {
  if (!state.config.enabled || !state.autoCompactEnabled) return false
  if (state.isTurnRunning || state.isCompacting) return false
  if (state.hasDraftInput || state.alreadyAttempted) return false
  if (now - state.idleSince < state.config.idleMs) return false
  if (state.autoCompactThreshold <= 0) return false
  return (
    state.tokenCount >=
    state.autoCompactThreshold * state.config.minUsageFraction
  )
}
