import { readdir } from 'fs/promises'
import { basename, isAbsolute, relative } from 'path'
import { ripGrepStream } from 'src/utils/ripgrep.js'
import { validateUuid } from 'src/utils/uuid.js'

export const SNIPPET_MAX_CHARS = 300
export const TOOL_RESULT_MAX_CHARS = 4000
export const MAX_SCANNED_MATCHES = 2000
const SEARCH_TIMEOUT_MS = 30_000
const TRANSCRIPT_EXTENSION = '.jsonl'
const ELLIPSIS = '…'
const FILE_SEPARATOR = '\0'

export type SessionRole = 'user' | 'assistant'
export type MatchSource = 'text' | 'tool_input' | 'tool_result'

export type TranscriptMatch = {
  sessionId?: string
  timestamp: string
  role: SessionRole
  source: MatchSource
  snippet: string
}

export type SessionMatch = TranscriptMatch & { sessionId: string }

export type SessionSearchResult = {
  matches: SessionMatch[]
  totalMatches: number
  stoppedEarly: boolean
}

export type SessionSearchOptions = {
  projectDir: string
  currentSessionId: string
  query: string
  regex?: boolean
  limit: number
  sessionId?: string
  role?: SessionRole
}

type MatchSpan = { index: number; length: number }
export type TextMatcher = (text: string) => MatchSpan | undefined

type Segment = { source: MatchSource; text: string }

export function buildMatcher(query: string, regex: boolean): TextMatcher {
  if (!regex) {
    const needle = query.toLowerCase()
    return text => {
      const index = text.toLowerCase().indexOf(needle)
      return index < 0 ? undefined : { index, length: needle.length }
    }
  }
  let pattern: RegExp
  try {
    pattern = new RegExp(query, 'i')
  } catch (error) {
    throw new Error(
      `Invalid regular expression "${query}": ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return text => {
    const found = pattern.exec(text)
    return found ? { index: found.index, length: found[0].length } : undefined
  }
}

export function buildSnippet(
  text: string,
  matchIndex: number,
  matchLength: number,
  maxChars: number = SNIPPET_MAX_CHARS,
): string {
  const windowChars = maxChars - 2 * ELLIPSIS.length
  const lead = Math.floor(Math.max(0, windowChars - matchLength) / 3)
  const start = Math.max(0, matchIndex - lead)
  const end = Math.min(text.length, start + windowChars)
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? ELLIPSIS : ''}${body}${end < text.length ? ELLIPSIS : ''}`
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(part => (typeof part?.text === 'string' ? (part.text as string) : ''))
    .join('\n')
}

function segmentOfBlock(block: unknown): Segment | undefined {
  if (typeof block !== 'object' || block === null) return undefined
  const { type, text, name, input, content } = block as Record<string, unknown>
  if (type === 'text' && typeof text === 'string')
    return { source: 'text', text }
  if (type === 'tool_use')
    return {
      source: 'tool_input',
      text: `${String(name ?? '')} ${JSON.stringify(input ?? {})}`,
    }
  if (type !== 'tool_result') return undefined
  const resultText = toolResultText(content)
  if (resultText.length > TOOL_RESULT_MAX_CHARS) return undefined
  return { source: 'tool_result', text: resultText }
}

function segmentsOf(content: unknown): Segment[] {
  if (typeof content === 'string') return [{ source: 'text', text: content }]
  if (!Array.isArray(content)) return []
  return content
    .map(segmentOfBlock)
    .filter((segment): segment is Segment => segment !== undefined)
}

export function parseTranscriptLine(
  line: string,
  matcher: TextMatcher,
  role?: SessionRole,
): TranscriptMatch | undefined {
  let row: Record<string, unknown>
  try {
    row = JSON.parse(line) as Record<string, unknown>
  } catch {
    return undefined
  }
  if (typeof row !== 'object' || row === null || row.isMeta) return undefined
  if (row.type !== 'user' && row.type !== 'assistant') return undefined
  if (role && row.type !== role) return undefined
  const message = row.message as { content?: unknown } | undefined
  for (const segment of segmentsOf(message?.content)) {
    if (role && segment.source === 'tool_result') continue
    const span = matcher(segment.text)
    if (!span) continue
    return {
      sessionId: typeof row.sessionId === 'string' ? row.sessionId : undefined,
      timestamp: typeof row.timestamp === 'string' ? row.timestamp : '',
      role: row.type,
      source: segment.source,
      snippet: buildSnippet(segment.text, span.index, span.length),
    }
  }
  return undefined
}

export function isTranscriptInFolder(folder: string, file: string): boolean {
  const relativePath = relative(folder, file)
  return (
    relativePath !== '' &&
    !isAbsolute(relativePath) &&
    relativePath === basename(relativePath) &&
    relativePath !== '..' &&
    relativePath.endsWith(TRANSCRIPT_EXTENSION)
  )
}

export function describeSearchFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM')
    return 'ripgrep is not available, so past sessions cannot be searched.'
  const detail = error instanceof Error ? error.message : String(error)
  return `Past session search failed (${detail}). If regex was set, the pattern may use syntax ripgrep does not support.`
}

function ripgrepArguments(options: SessionSearchOptions): string[] {
  const needle = options.regex
    ? options.query
    : JSON.stringify(options.query).slice(1, -1)
  return [
    '--null',
    '--no-line-number',
    '--no-heading',
    '--color',
    'never',
    '--no-ignore',
    '--max-depth',
    '1',
    '--sortr',
    'modified',
    '--ignore-case',
    ...(options.regex ? [] : ['--fixed-strings']),
    '--glob',
    `${options.sessionId ?? '*'}${TRANSCRIPT_EXTENSION}`,
    '--glob',
    `!${options.currentSessionId}${TRANSCRIPT_EXTENSION}`,
    '-e',
    needle,
  ]
}

async function hasTranscripts(projectDir: string): Promise<boolean> {
  const names = await readdir(projectDir).catch(() => [] as string[])
  return names.some(name => name.endsWith(TRANSCRIPT_EXTENSION))
}

export async function searchSessions(
  options: SessionSearchOptions,
  callerSignal: AbortSignal,
): Promise<SessionSearchResult> {
  const { projectDir, currentSessionId, sessionId, role, limit } = options
  if (sessionId !== undefined && !validateUuid(sessionId))
    throw new Error('sessionId must be the UUID of a past session.')
  const matcher = buildMatcher(options.query, options.regex === true)
  const empty = { matches: [], totalMatches: 0, stoppedEarly: false }
  if (!(await hasTranscripts(projectDir))) return empty

  const found: SessionMatch[] = []
  const capReached = new AbortController()
  const signal = AbortSignal.any([
    callerSignal,
    capReached.signal,
    AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  ])
  const stopped = new Promise<void>(resolve =>
    signal.addEventListener('abort', () => resolve(), { once: true }),
  )
  const collect = (lines: string[]): void => {
    for (const line of lines) {
      if (found.length >= MAX_SCANNED_MATCHES) return capReached.abort()
      const separatorIndex = line.indexOf(FILE_SEPARATOR)
      if (separatorIndex < 0) continue
      const file = line.slice(0, separatorIndex)
      const fileSessionId = basename(file, TRANSCRIPT_EXTENSION)
      if (!isTranscriptInFolder(projectDir, file)) continue
      if (fileSessionId === currentSessionId) continue
      const match = parseTranscriptLine(
        line.slice(separatorIndex + 1),
        matcher,
        role,
      )
      if (match)
        found.push({ ...match, sessionId: match.sessionId ?? fileSessionId })
    }
  }
  const search = ripGrepStream(
    ripgrepArguments(options),
    projectDir,
    signal,
    collect,
  ).catch(error => {
    if (!signal.aborted) throw new Error(describeSearchFailure(error))
  })
  await Promise.race([search, stopped])

  found.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  return {
    matches: found.slice(0, limit),
    totalMatches: found.length,
    stoppedEarly: signal.aborted,
  }
}
