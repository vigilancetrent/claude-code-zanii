import { statSync } from 'fs'
import { join, resolve } from 'path'
import {
  getIsNonInteractiveSession,
  getIsRemoteMode,
  getOriginalCwd,
  getSessionId,
} from '../../bootstrap/state.js'
import { registerCleanup } from '../cleanupRegistry.js'
import { logForDebugging } from '../debug.js'
import { getClaudeConfigHomeDir } from '../envUtils.js'
import { errorMessage } from '../errors.js'
import { execFileNoThrowWithCwd } from '../execFileNoThrow.js'
import { isProcessRunning } from '../genericProcessUtils.js'
import { getTranscriptPathForSession } from '../sessionStorage.js'
import { getInitialSettings } from '../settings/settings.js'
import { getAgentId } from '../teammate.js'
import {
  type InterruptedSession,
  isMarkerTooOld,
  judgeMarker,
  type MarkerVerdict,
  parseProcessStartTime,
} from './interruptedSessions.js'
import {
  readTurnMarkers,
  removeTurnMarker,
  removeTurnMarkerFile,
  type StoredTurnMarker,
  type TurnMarker,
  toRequestPreview,
  turnMarkerFileName,
  writeTurnMarker,
} from './turnMarker.js'

const PROCESS_START_PROBE_TIMEOUT_MS = 5000
const MILLISECONDS_PER_SECOND = 1000

const ownProcessStartedAt = Math.round(
  Date.now() - process.uptime() * MILLISECONDS_PER_SECOND,
)
let markedSessionId: string | undefined
let cleanupRegistered = false

function getRunningDirectory(): string {
  return join(getClaudeConfigHomeDir(), 'running')
}

export function isInterruptedSessionTrackingEnabled(): boolean {
  if (getIsNonInteractiveSession() || getIsRemoteMode()) return false
  if (getAgentId() != null) return false
  return getInitialSettings().resumeInterruptedSessions !== 'off'
}

export function endTurnMarker(): void {
  if (markedSessionId === undefined) return
  const sessionId = markedSessionId
  markedSessionId = undefined
  try {
    removeTurnMarker(getRunningDirectory(), sessionId)
  } catch (error) {
    logForDebugging(
      `[interruptedSessions] end of turn failed: ${errorMessage(error)}`,
    )
  }
}

export function beginTurnMarker(requestText: string): void {
  try {
    if (!isInterruptedSessionTrackingEnabled()) return
    endTurnMarker()
    if (!cleanupRegistered) {
      cleanupRegistered = true
      registerCleanup(async () => endTurnMarker())
    }
    const sessionId = getSessionId()
    const written = writeTurnMarker(getRunningDirectory(), {
      sessionId,
      projectFolder: getOriginalCwd(),
      pid: process.pid,
      processStartedAt: ownProcessStartedAt,
      turnStartedAt: Date.now(),
      requestPreview: toRequestPreview(requestText),
    })
    if (written) markedSessionId = sessionId
  } catch (error) {
    logForDebugging(
      `[interruptedSessions] start of turn failed: ${errorMessage(error)}`,
    )
  }
}

function isSameFolder(first: string, second: string): boolean {
  const normalize = (folder: string): string =>
    process.platform === 'win32'
      ? resolve(folder).toLowerCase()
      : resolve(folder)
  return normalize(first) === normalize(second)
}

async function probeProcessStartTime(pid: number): Promise<number | undefined> {
  const [file, args] =
    process.platform === 'win32'
      ? [
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`,
          ],
        ]
      : ['ps', ['-o', 'lstart=', '-p', String(pid)]]
  const result = await execFileNoThrowWithCwd(file, args, {
    timeout: PROCESS_START_PROBE_TIMEOUT_MS,
    env: { ...process.env, LC_ALL: 'C' },
  })
  return result.code === 0 ? parseProcessStartTime(result.stdout) : undefined
}

function transcriptModifiedAt(sessionId: string): number | undefined {
  try {
    return statSync(getTranscriptPathForSession(sessionId)).mtimeMs
  } catch {
    return undefined
  }
}

type JudgedMarker = { verdict: MarkerVerdict; interruptedAt: number }

async function judgeStoredMarker(marker: TurnMarker): Promise<JudgedMarker> {
  const transcriptChangedAt = transcriptModifiedAt(marker.sessionId)
  const isOtherProcess = marker.pid !== process.pid
  const processIsRunning = isOtherProcess && isProcessRunning(marker.pid)
  const verdict = judgeMarker(marker, {
    now: Date.now(),
    ownPid: process.pid,
    ownProcessStartedAt,
    processIsRunning,
    observedProcessStartedAt: processIsRunning
      ? await probeProcessStartTime(marker.pid)
      : undefined,
    transcriptExists: transcriptChangedAt !== undefined,
  })
  return {
    verdict,
    interruptedAt: Math.max(marker.turnStartedAt, transcriptChangedAt ?? 0),
  }
}

async function inspectStoredMarker(
  stored: StoredTurnMarker,
): Promise<InterruptedSession | null> {
  const directory = getRunningDirectory()
  const { marker } = stored
  if (marker === null || isMarkerTooOld(marker, Date.now())) {
    removeTurnMarkerFile(directory, stored.fileName)
    return null
  }
  if (!isSameFolder(marker.projectFolder, getOriginalCwd())) return null
  const { verdict, interruptedAt } = await judgeStoredMarker(marker)
  if (verdict === 'discard') removeTurnMarkerFile(directory, stored.fileName)
  if (verdict !== 'interrupted') return null
  if (marker.sessionId === getSessionId()) {
    removeTurnMarkerFile(directory, stored.fileName)
    return null
  }
  return { marker, interruptedAt }
}

export async function findInterruptedSessions(): Promise<InterruptedSession[]> {
  const interrupted: InterruptedSession[] = []
  for (const stored of readTurnMarkers(getRunningDirectory())) {
    const session = await inspectStoredMarker(stored)
    if (session !== null) interrupted.push(session)
  }
  return interrupted
}

export async function forgetInterruptedMarkerOf(
  sessionId: string,
): Promise<void> {
  const fileName = turnMarkerFileName(sessionId)
  const stored = readTurnMarkers(getRunningDirectory()).find(
    candidate => candidate.fileName === fileName,
  )
  if (!stored?.marker) return
  const { verdict } = await judgeStoredMarker(stored.marker)
  if (verdict === 'interrupted') {
    removeTurnMarkerFile(getRunningDirectory(), fileName)
  }
}
