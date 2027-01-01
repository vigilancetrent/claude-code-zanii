import { formatRelativeTimeAgo } from '../format.js'
import type { TurnMarker } from './turnMarker.js'

export const MARKER_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
export const CRASH_LOOP_WINDOW_MS = 60 * 1000
export const MAX_LISTED_SESSIONS = 3
export const PROCESS_START_TOLERANCE_MS = 10 * 1000

export type MarkerVerdict = 'interrupted' | 'running' | 'own' | 'discard'

export type MarkerFacts = {
  now: number
  ownPid: number
  ownProcessStartedAt: number
  processIsRunning: boolean
  observedProcessStartedAt: number | undefined
  transcriptExists: boolean
}

export type InterruptedSession = {
  marker: TurnMarker
  interruptedAt: number
}

function startedAtSameTime(first: number, second: number): boolean {
  return Math.abs(first - second) <= PROCESS_START_TOLERANCE_MS
}

export function isMarkerTooOld(marker: TurnMarker, now: number): boolean {
  return now - marker.turnStartedAt > MARKER_MAX_AGE_MS
}

export function judgeMarker(
  marker: TurnMarker | null,
  facts: MarkerFacts,
): MarkerVerdict {
  if (marker === null) return 'discard'
  const isOwnProcess =
    marker.pid === facts.ownPid &&
    startedAtSameTime(marker.processStartedAt, facts.ownProcessStartedAt)
  if (isOwnProcess) return 'own'
  if (isMarkerTooOld(marker, facts.now)) return 'discard'
  if (!facts.transcriptExists) return 'discard'
  if (marker.pid === facts.ownPid) return 'interrupted'
  if (!facts.processIsRunning) return 'interrupted'
  if (facts.observedProcessStartedAt === undefined) return 'running'
  return startedAtSameTime(
    marker.processStartedAt,
    facts.observedProcessStartedAt,
  )
    ? 'running'
    : 'interrupted'
}

export function stoppedSoonAfterStart(marker: TurnMarker): boolean {
  return marker.turnStartedAt - marker.processStartedAt < CRASH_LOOP_WINDOW_MS
}

export function selectInterruptedSessions(
  sessions: readonly InterruptedSession[],
): InterruptedSession[] {
  return [...sessions]
    .sort((first, second) => second.interruptedAt - first.interruptedAt)
    .slice(0, MAX_LISTED_SESSIONS)
}

export function resumeCommand(sessionId: string): string {
  return `ccz --resume ${sessionId}`
}

function describeSession(session: InterruptedSession, now: number): string {
  const when = formatRelativeTimeAgo(new Date(session.interruptedAt), {
    now: new Date(now),
    style: 'long',
  })
  const request = session.marker.requestPreview || '(no request text)'
  const crashLoopNote = stoppedSoonAfterStart(session.marker)
    ? '\n    stopped soon after start, so a restart may fail the same way'
    : ''
  return `  ${when}: ${request}${crashLoopNote}\n    ${resumeCommand(session.marker.sessionId)}`
}

export function formatInterruptedNotice(
  sessions: readonly InterruptedSession[],
  now: number,
): string | null {
  const listed = selectInterruptedSessions(sessions)
  if (listed.length === 0) return null
  const heading =
    listed.length === 1
      ? 'A session in this folder was interrupted in the middle of a turn. To continue it:'
      : 'Sessions in this folder were interrupted in the middle of a turn. To continue one:'
  return [
    heading,
    ...listed.map(session => describeSession(session, now)),
  ].join('\n')
}

export function parseProcessStartTime(
  commandOutput: string,
): number | undefined {
  const startedAt = Date.parse(commandOutput.trim())
  return Number.isNaN(startedAt) ? undefined : startedAt
}
