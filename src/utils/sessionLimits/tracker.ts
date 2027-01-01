import {
  findNewLimitWarnings,
  findReachedLimit,
  formatLimitWarning,
  formatMissingPrice,
  mergeSessionLimits,
  type SessionLimitHit,
  type SessionLimitName,
  type SessionLimits,
  type SessionTotals,
  shouldExplainMissingPrice,
} from './limits.js'

const PER_USER_TURN_LIMITS: SessionLimitName[] = ['maxTurns', 'maxToolCalls']
const LIMIT_REMOVED = 0

export type SessionLimitReviewInput = {
  settingsLimits: SessionLimits | undefined
  costUsd: number
  tokens: number
  model: string
  modelHasPrice: boolean
}

export type SessionLimitReview = {
  notices: string[]
  hit: SessionLimitHit | null
  totals: SessionTotals
}

export class SessionLimitTracker {
  private flagLimits: SessionLimits = {}
  private sessionOverrides: SessionLimits = {}
  private warned = new Set<SessionLimitName>()
  private missingPriceExplained = false
  private turnsThisUserTurn = 0
  private toolCallsThisUserTurn = 0

  setFlagLimits(limits: SessionLimits): void {
    this.flagLimits = limits
  }

  beginUserTurn(): void {
    this.turnsThisUserTurn = 0
    this.toolCallsThisUserTurn = 0
    for (const name of PER_USER_TURN_LIMITS) this.warned.delete(name)
  }

  recordModelRequest(): void {
    this.turnsThisUserTurn += 1
  }

  recordToolCalls(count: number): void {
    if (count > 0) this.toolCallsThisUserTurn += count
  }

  setLimitForSession(name: SessionLimitName, value: number): void {
    this.sessionOverrides = { ...this.sessionOverrides, [name]: value }
    this.warned.delete(name)
  }

  removeLimitForSession(name: SessionLimitName): void {
    this.setLimitForSession(name, LIMIT_REMOVED)
  }

  effectiveLimits(settingsLimits: SessionLimits | undefined): SessionLimits {
    return mergeSessionLimits(
      settingsLimits,
      this.flagLimits,
      this.sessionOverrides,
    )
  }

  review(input: SessionLimitReviewInput): SessionLimitReview {
    const limits = this.effectiveLimits(input.settingsLimits)
    const totals: SessionTotals = {
      costUsd: input.costUsd,
      tokens: input.tokens,
      turnsThisUserTurn: this.turnsThisUserTurn,
      toolCallsThisUserTurn: this.toolCallsThisUserTurn,
    }
    const notices: string[] = []
    if (
      shouldExplainMissingPrice(
        limits,
        input.modelHasPrice,
        this.missingPriceExplained,
      )
    ) {
      this.missingPriceExplained = true
      notices.push(formatMissingPrice(input.model))
    }
    for (const warning of findNewLimitWarnings(limits, totals, this.warned)) {
      this.warned.add(warning.name)
      notices.push(formatLimitWarning(warning))
    }
    return { notices, hit: findReachedLimit(limits, totals), totals }
  }
}
