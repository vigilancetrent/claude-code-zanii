import { parseGitRemote } from '../detectRepository.js'

export type StatusLineRepo = {
  host: string
  owner: string
  name: string
}

export type PromptCacheField = {
  warm: boolean
  caching_observed: boolean
  expires_at: number | null
  hit_ratio: number | null
}

export type CacheStatsSnapshot = {
  signature: string | null
  lastResetAt: number | null
  lastHitRate: number | null
}

export const PROMPT_CACHE_TTL_MS = 60 * 60 * 1000

const BOUNDARY_REFRESH_SLACK_MS = 500
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1
const URL_REMOTE = /^([a-z]+:\/\/[^/]+\/)(.+)$/i
const SCP_REMOTE = /^(git@[^:/]+:)(.+)$/

export function parseStatusLineRepo(remoteUrl: string): StatusLineRepo | null {
  const trimmed = remoteUrl.trim()
  const direct = parseGitRemote(trimmed)
  if (direct) return direct

  const match = trimmed.match(URL_REMOTE) ?? trimmed.match(SCP_REMOTE)
  if (!match?.[1] || !match[2]) return null
  const segments = match[2].split('/').filter(Boolean)
  if (segments.length < 3) return null

  const withSingleGroup = parseGitRemote(
    `${match[1]}${segments[0]}/${segments.at(-1)}`,
  )
  if (!withSingleGroup) return null
  return { ...withSingleGroup, owner: segments.slice(0, -1).join('/') }
}

function signatureShowsCaching(signature: string | null): boolean {
  if (!signature) return false
  const [, cacheCreationTokens, cacheReadTokens] = signature
    .split('|')
    .map(Number)
  return (cacheCreationTokens ?? 0) + (cacheReadTokens ?? 0) > 0
}

export function buildPromptCacheField(
  stats: CacheStatsSnapshot,
  nowMs: number,
): PromptCacheField | undefined {
  if (stats.signature === null && stats.lastResetAt === null) return undefined

  const cachingObserved = signatureShowsCaching(stats.signature)
  const expiresAtMs =
    cachingObserved && stats.lastResetAt !== null
      ? stats.lastResetAt + PROMPT_CACHE_TTL_MS
      : null
  return {
    warm: expiresAtMs !== null && expiresAtMs > nowMs,
    caching_observed: cachingObserved,
    expires_at: expiresAtMs === null ? null : Math.floor(expiresAtMs / 1000),
    hit_ratio: stats.lastHitRate === null ? null : stats.lastHitRate / 100,
  }
}

export function delayUntilNextBoundaryMs(
  boundariesEpochSeconds: ReadonlyArray<number | null | undefined>,
  nowMs: number,
): number | null {
  const futureBoundariesMs = boundariesEpochSeconds
    .filter((boundary): boundary is number => typeof boundary === 'number')
    .map(boundary => boundary * 1000)
    .filter(boundaryMs => boundaryMs > nowMs)
  if (futureBoundariesMs.length === 0) return null
  const delayMs =
    Math.min(...futureBoundariesMs) - nowMs + BOUNDARY_REFRESH_SLACK_MS
  return Math.min(delayMs, MAX_TIMER_DELAY_MS)
}
