import { describe, expect, test } from 'bun:test'
import {
  CRASH_LOOP_WINDOW_MS,
  formatInterruptedNotice,
  type InterruptedSession,
  judgeMarker,
  MARKER_MAX_AGE_MS,
  type MarkerFacts,
  parseProcessStartTime,
  resumeCommand,
  selectInterruptedSessions,
  stoppedSoonAfterStart,
} from '../interruptedSessions'
import { parseTurnMarker, type TurnMarker } from '../turnMarker'

const NOW = 1_800_000_000_000
const HOUR_MS = 60 * 60 * 1000

function markerOf(overrides: Partial<TurnMarker> = {}): TurnMarker {
  return {
    sessionId: '11111111-2222-3333-4444-555555555555',
    projectFolder: '/work/project',
    pid: 4242,
    processStartedAt: NOW - 3 * HOUR_MS,
    turnStartedAt: NOW - HOUR_MS,
    requestPreview: 'fix the login bug',
    ...overrides,
  }
}

function factsOf(overrides: Partial<MarkerFacts> = {}): MarkerFacts {
  return {
    now: NOW,
    ownPid: 999,
    ownProcessStartedAt: NOW - 1000,
    processIsRunning: false,
    observedProcessStartedAt: undefined,
    transcriptExists: true,
    ...overrides,
  }
}

function sessionOf(id: string, interruptedAt: number): InterruptedSession {
  return { marker: markerOf({ sessionId: id }), interruptedAt }
}

describe('judgeMarker', () => {
  test('a dead process is interrupted', () => {
    expect(judgeMarker(markerOf(), factsOf())).toBe('interrupted')
  })

  test('a live process with an unknown start time is running', () => {
    expect(judgeMarker(markerOf(), factsOf({ processIsRunning: true }))).toBe(
      'running',
    )
  })

  test('a live process that started at the recorded time is running', () => {
    const marker = markerOf()
    const facts = factsOf({
      processIsRunning: true,
      observedProcessStartedAt: marker.processStartedAt + 900,
    })
    expect(judgeMarker(marker, facts)).toBe('running')
  })

  test('a reused process id with another start time is interrupted', () => {
    const marker = markerOf()
    const facts = factsOf({
      processIsRunning: true,
      observedProcessStartedAt: marker.processStartedAt + HOUR_MS,
    })
    expect(judgeMarker(marker, facts)).toBe('interrupted')
  })

  test('the marker of the current process is own', () => {
    const marker = markerOf({ pid: 999, processStartedAt: NOW - 1000 })
    expect(judgeMarker(marker, factsOf())).toBe('own')
  })

  test('an earlier process that had our process id is interrupted', () => {
    const marker = markerOf({ pid: 999 })
    expect(judgeMarker(marker, factsOf())).toBe('interrupted')
  })

  test('a marker older than the limit is discarded', () => {
    const marker = markerOf({
      processStartedAt: NOW - MARKER_MAX_AGE_MS - 2 * HOUR_MS,
      turnStartedAt: NOW - MARKER_MAX_AGE_MS - 1,
    })
    expect(judgeMarker(marker, factsOf())).toBe('discard')
  })

  test('a marker without a transcript is discarded', () => {
    expect(judgeMarker(markerOf(), factsOf({ transcriptExists: false }))).toBe(
      'discard',
    )
  })

  test('broken JSON is discarded', () => {
    expect(judgeMarker(parseTurnMarker('{"sessionId":'), factsOf())).toBe(
      'discard',
    )
  })
})

describe('stoppedSoonAfterStart', () => {
  test('flags a turn that began within the crash loop window', () => {
    const marker = markerOf({
      processStartedAt: NOW - CRASH_LOOP_WINDOW_MS + 1,
      turnStartedAt: NOW,
    })
    expect(stoppedSoonAfterStart(marker)).toBe(true)
  })

  test('does not flag a turn that began after the window', () => {
    const marker = markerOf({
      processStartedAt: NOW - CRASH_LOOP_WINDOW_MS,
      turnStartedAt: NOW,
    })
    expect(stoppedSoonAfterStart(marker)).toBe(false)
  })
})

describe('selectInterruptedSessions', () => {
  test('lists the newest three, newest first', () => {
    const sessions = [
      sessionOf('a', NOW - 4 * HOUR_MS),
      sessionOf('b', NOW - HOUR_MS),
      sessionOf('c', NOW - 3 * HOUR_MS),
      sessionOf('d', NOW - 2 * HOUR_MS),
    ]
    const listed = selectInterruptedSessions(sessions)
    expect(listed.map(session => session.marker.sessionId)).toEqual([
      'b',
      'd',
      'c',
    ])
  })
})

describe('formatInterruptedNotice', () => {
  test('returns null when nothing was interrupted', () => {
    expect(formatInterruptedNotice([], NOW)).toBeNull()
  })

  test('shows the time, the request and the exact resume command', () => {
    const session = sessionOf('abc-123', NOW - 2 * HOUR_MS)
    const notice = formatInterruptedNotice([session], NOW) ?? ''
    expect(notice).toContain('2 hours ago: fix the login bug')
    expect(notice).toContain('ccz --resume abc-123')
    expect(notice).not.toContain('stopped soon after start')
  })

  test('marks a session that stopped soon after start', () => {
    const marker = markerOf({
      processStartedAt: NOW - HOUR_MS - 5000,
      turnStartedAt: NOW - HOUR_MS,
    })
    const notice =
      formatInterruptedNotice(
        [{ marker, interruptedAt: NOW - HOUR_MS }],
        NOW,
      ) ?? ''
    expect(notice).toContain('stopped soon after start')
  })

  test('lists at most three sessions', () => {
    const sessions = ['a', 'b', 'c', 'd'].map((id, index) =>
      sessionOf(id, NOW - (index + 1) * HOUR_MS),
    )
    const notice = formatInterruptedNotice(sessions, NOW) ?? ''
    expect(notice.split('ccz --resume').length - 1).toBe(3)
    expect(notice).not.toContain(resumeCommand('d'))
  })
})

describe('parseProcessStartTime', () => {
  test('reads the ps and PowerShell formats', () => {
    expect(parseProcessStartTime('Fri Jan  1 10:00:00 2027\n')).toBe(
      new Date(2027, 0, 1, 10).getTime(),
    )
    expect(parseProcessStartTime('2027-01-01T10:00:00.0000000Z\r\n')).toBe(
      Date.UTC(2027, 0, 1, 10),
    )
  })

  test('returns undefined for output that is not a date', () => {
    expect(parseProcessStartTime('')).toBeUndefined()
    expect(parseProcessStartTime('no such process')).toBeUndefined()
  })
})
