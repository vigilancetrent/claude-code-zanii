import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { debugMock } from '../../../../tests/mocks/debug'

mock.module('src/utils/debug.ts', debugMock)

const {
  parseTurnMarker,
  readTurnMarkers,
  removeTurnMarker,
  REQUEST_PREVIEW_MAX_CHARS,
  toRequestPreview,
  turnMarkerFileName,
  writeTurnMarker,
} = await import('../turnMarker')

const SESSION_ID = '11111111-2222-3333-4444-555555555555'

function markerOf(requestPreview: string) {
  return {
    sessionId: SESSION_ID,
    projectFolder: '/work/project',
    pid: 4242,
    processStartedAt: 1_800_000_000_000,
    turnStartedAt: 1_800_000_060_000,
    requestPreview,
  }
}

let folder: string
let directory: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'turn-marker-'))
  directory = join(folder, 'running')
})

afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

describe('writeTurnMarker', () => {
  test('creates the folder and writes a marker that reads back', () => {
    expect(writeTurnMarker(directory, markerOf('first request'))).toBe(true)
    expect(readTurnMarkers(directory)).toEqual([
      {
        fileName: turnMarkerFileName(SESSION_ID),
        marker: markerOf('first request'),
      },
    ])
  })

  test('replaces an existing marker and leaves no temporary file', () => {
    writeTurnMarker(directory, markerOf('first request'))
    writeTurnMarker(directory, markerOf('second request'))
    expect(readdirSync(directory)).toEqual([turnMarkerFileName(SESSION_ID)])
    const stored = readFileSync(
      join(directory, turnMarkerFileName(SESSION_ID)),
      'utf8',
    )
    expect(parseTurnMarker(stored)?.requestPreview).toBe('second request')
  })

  test('returns false and does not throw when the folder cannot be made', () => {
    const blockingFile = join(folder, 'blocked')
    writeFileSync(blockingFile, 'not a folder')
    expect(writeTurnMarker(join(blockingFile, 'running'), markerOf('x'))).toBe(
      false,
    )
  })

  test('refuses a session id that is not safe as a file name', () => {
    const marker = { ...markerOf('x'), sessionId: '../escape' }
    expect(writeTurnMarker(directory, marker)).toBe(false)
    expect(existsSync(join(folder, 'escape.json'))).toBe(false)
  })
})

describe('removeTurnMarker', () => {
  test('removes the marker', () => {
    writeTurnMarker(directory, markerOf('first request'))
    removeTurnMarker(directory, SESSION_ID)
    expect(readTurnMarkers(directory)).toEqual([])
  })

  test('does not throw when the marker or the folder is missing', () => {
    expect(() => removeTurnMarker(directory, SESSION_ID)).not.toThrow()
  })
})

describe('readTurnMarkers', () => {
  test('reports an unreadable marker as null', () => {
    writeTurnMarker(directory, markerOf('first request'))
    writeFileSync(join(directory, 'broken.json'), '{"sessionId":')
    const broken = readTurnMarkers(directory).find(
      stored => stored.fileName === 'broken.json',
    )
    expect(broken?.marker).toBeNull()
  })

  test('rejects a marker stored under another session name', () => {
    writeFileSync(
      join(folder, 'other.json'),
      JSON.stringify(markerOf('first request')),
    )
    expect(readTurnMarkers(folder)[0]?.marker).toBeNull()
  })

  test('returns nothing when the folder does not exist', () => {
    expect(readTurnMarkers(directory)).toEqual([])
  })
})

describe('parseTurnMarker', () => {
  test('rejects missing fields and wrong types', () => {
    expect(parseTurnMarker('null')).toBeNull()
    expect(parseTurnMarker('{"sessionId":"a"}')).toBeNull()
    expect(
      parseTurnMarker(JSON.stringify({ ...markerOf('x'), pid: '4242' })),
    ).toBeNull()
    expect(
      parseTurnMarker(JSON.stringify({ ...markerOf('x'), sessionId: 'a b;c' })),
    ).toBeNull()
  })
})

describe('toRequestPreview', () => {
  test('keeps one line of at most the preview length without control characters', () => {
    const preview = toRequestPreview(`  fix\n\u001b[31mthis ${'x'.repeat(200)}`)
    expect(preview.startsWith('fix [31mthis x')).toBe(true)
    expect(preview.length).toBe(REQUEST_PREVIEW_MAX_CHARS)
  })
})
