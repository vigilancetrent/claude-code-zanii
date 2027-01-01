import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { join } from 'path'
import { logForDebugging } from '../debug.js'
import { errorMessage } from '../errors.js'

export const REQUEST_PREVIEW_MAX_CHARS = 120
const MARKER_FILE_SUFFIX = '.json'
const SESSION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
const CONTROL_OR_WHITESPACE_RUN = /[\s\p{Cc}]+/gu

export type TurnMarker = {
  sessionId: string
  projectFolder: string
  pid: number
  processStartedAt: number
  turnStartedAt: number
  requestPreview: string
}

export type StoredTurnMarker = {
  fileName: string
  marker: TurnMarker | null
}

export function toRequestPreview(requestText: string): string {
  return requestText
    .replace(CONTROL_OR_WHITESPACE_RUN, ' ')
    .trim()
    .slice(0, REQUEST_PREVIEW_MAX_CHARS)
}

export function turnMarkerFileName(sessionId: string): string {
  return `${sessionId}${MARKER_FILE_SUFFIX}`
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function parseTurnMarker(text: string): TurnMarker | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const { sessionId, projectFolder, requestPreview } = record
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    return null
  }
  if (typeof projectFolder !== 'string' || projectFolder.length === 0) {
    return null
  }
  if (!isPositiveInteger(record.pid)) return null
  if (!isTimestamp(record.processStartedAt)) return null
  if (!isTimestamp(record.turnStartedAt)) return null
  return {
    sessionId,
    projectFolder,
    pid: record.pid,
    processStartedAt: record.processStartedAt,
    turnStartedAt: record.turnStartedAt,
    requestPreview:
      typeof requestPreview === 'string'
        ? toRequestPreview(requestPreview)
        : '',
  }
}

function removeFileQuietly(path: string): void {
  try {
    unlinkSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    logForDebugging(
      `[interruptedSessions] could not remove ${path}: ${errorMessage(error)}`,
    )
  }
}

export function writeTurnMarker(
  directory: string,
  marker: TurnMarker,
): boolean {
  if (!SESSION_ID_PATTERN.test(marker.sessionId)) return false
  const finalPath = join(directory, turnMarkerFileName(marker.sessionId))
  const temporaryPath = `${finalPath}.${process.pid}.tmp`
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    writeFileSync(temporaryPath, JSON.stringify(marker), { mode: 0o600 })
    renameSync(temporaryPath, finalPath)
    return true
  } catch (error) {
    logForDebugging(
      `[interruptedSessions] could not write marker: ${errorMessage(error)}`,
    )
    removeFileQuietly(temporaryPath)
    return false
  }
}

export function removeTurnMarkerFile(
  directory: string,
  fileName: string,
): void {
  removeFileQuietly(join(directory, fileName))
}

export function removeTurnMarker(directory: string, sessionId: string): void {
  if (!SESSION_ID_PATTERN.test(sessionId)) return
  removeTurnMarkerFile(directory, turnMarkerFileName(sessionId))
}

function readStoredTurnMarker(
  directory: string,
  fileName: string,
): StoredTurnMarker {
  try {
    const marker = parseTurnMarker(
      readFileSync(join(directory, fileName), 'utf8'),
    )
    const nameMatches =
      marker !== null && turnMarkerFileName(marker.sessionId) === fileName
    return { fileName, marker: nameMatches ? marker : null }
  } catch (error) {
    logForDebugging(
      `[interruptedSessions] could not read ${fileName}: ${errorMessage(error)}`,
    )
    return { fileName, marker: null }
  }
}

export function readTurnMarkers(directory: string): StoredTurnMarker[] {
  let fileNames: string[]
  try {
    fileNames = readdirSync(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logForDebugging(
        `[interruptedSessions] could not list markers: ${errorMessage(error)}`,
      )
    }
    return []
  }
  return fileNames
    .filter(fileName => fileName.endsWith(MARKER_FILE_SUFFIX))
    .map(fileName => readStoredTurnMarker(directory, fileName))
}
