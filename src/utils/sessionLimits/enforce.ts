import {
  getTotalCacheCreationInputTokens,
  getTotalCacheReadInputTokens,
  getTotalCostUSD,
  getTotalInputTokens,
  getTotalOutputTokens,
} from '../../bootstrap/state.js'
import type { ToolUseContext } from '../../Tool.js'
import { getAPIProvider } from '../model/providers.js'
import { isModelPriced } from '../modelCost.js'
import { getInitialSettings } from '../settings/settings.js'
import { getInteractiveHost } from './interactiveHost.js'
import {
  formatLimitReached,
  raisedLimitValue,
  type SessionLimitHit,
  type SessionLimits,
} from './limits.js'
import { SessionLimitTracker } from './tracker.js'

export type LimitDecision = 'raise' | 'remove' | 'stop'

export type LimitPrompt = (
  hit: SessionLimitHit,
  message: string,
  toolUseContext: ToolUseContext,
) => Promise<LimitDecision>

export type SessionLimitStop = { hit: SessionLimitHit; message: string }

const sessionLimitTracker = new SessionLimitTracker()

export function setSessionLimitFlags(limits: SessionLimits): void {
  sessionLimitTracker.setFlagLimits(limits)
}

export function beginUserTurnForSessionLimits(): void {
  sessionLimitTracker.beginUserTurn()
}

export function recordToolCallsForSessionLimits(count: number): void {
  sessionLimitTracker.recordToolCalls(count)
}

function getSessionTokenTotal(): number {
  return (
    getTotalInputTokens() +
    getTotalOutputTokens() +
    getTotalCacheReadInputTokens() +
    getTotalCacheCreationInputTokens()
  )
}

function showNotice(text: string): void {
  const host = getInteractiveHost()
  if (host) {
    host.showNotice(text)
    return
  }
  process.stderr.write(`${text}\n`)
}

function applyDecision(decision: LimitDecision, hit: SessionLimitHit): void {
  if (decision === 'raise') {
    sessionLimitTracker.setLimitForSession(
      hit.name,
      raisedLimitValue(hit.limit, hit.current),
    )
  }
  if (decision === 'remove') sessionLimitTracker.removeLimitForSession(hit.name)
}

export async function passSessionLimitGate(
  toolUseContext: ToolUseContext,
  askUser: LimitPrompt | undefined,
): Promise<SessionLimitStop | null> {
  const settings = getInitialSettings()
  const model = toolUseContext.options.mainLoopModel
  for (;;) {
    const review = sessionLimitTracker.review({
      settingsLimits: settings.sessionLimits,
      costUsd: getTotalCostUSD(),
      tokens: getSessionTokenTotal(),
      model,
      modelHasPrice: isModelPriced(
        model,
        settings.modelPricing,
        getAPIProvider(),
      ),
    })
    for (const notice of review.notices) showNotice(notice)
    if (!review.hit) {
      sessionLimitTracker.recordModelRequest()
      return null
    }
    const message = formatLimitReached(review.hit, review.totals)
    const canAsk = askUser !== undefined && !toolUseContext.agentId
    const decision = canAsk
      ? await askUser(review.hit, message, toolUseContext)
      : 'stop'
    if (decision === 'stop') {
      if (!toolUseContext.agentId) showNotice(`Stopped. ${message}`)
      return { hit: review.hit, message }
    }
    applyDecision(decision, review.hit)
  }
}
