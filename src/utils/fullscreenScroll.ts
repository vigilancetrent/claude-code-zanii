import { getInitialSettings } from './settings/settings.js'

export const DEFAULT_SCROLL_SPEED = 1
export const MAX_SCROLL_SPEED = 20
export const MIN_PROSE_WIDTH = 20

export function parseScrollSpeed(
  raw: string | number | undefined,
): number | undefined {
  if (raw === undefined || raw === '') return undefined
  const speed = typeof raw === 'number' ? raw : Number(raw.trim())
  if (!Number.isFinite(speed) || speed <= 0) return undefined
  return Math.min(speed, MAX_SCROLL_SPEED)
}

export function resolveScrollSpeed(
  environmentValue: string | undefined,
  storedValue: number | undefined,
): number {
  return (
    parseScrollSpeed(environmentValue) ??
    parseScrollSpeed(storedValue) ??
    DEFAULT_SCROLL_SPEED
  )
}

export function readScrollSpeed(): number {
  return resolveScrollSpeed(
    process.env.CLAUDE_CODE_SCROLL_SPEED,
    getInitialSettings().scrollSpeed,
  )
}

export function isAutoScrollEnabled(): boolean {
  return getInitialSettings().autoScrollEnabled !== false
}

export function isWheelScrollAccelerationEnabled(): boolean {
  return getInitialSettings().wheelScrollAccelerationEnabled !== false
}

export function resolveProseWidth(
  maxProseWidth: number | undefined,
): number | undefined {
  if (maxProseWidth === undefined || !Number.isFinite(maxProseWidth)) {
    return undefined
  }
  return Math.max(MIN_PROSE_WIDTH, Math.floor(maxProseWidth))
}
