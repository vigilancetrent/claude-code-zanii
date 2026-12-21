import { createReadStream } from 'fs'
import { readdir, stat } from 'fs/promises'
import { basename, join } from 'path'
import { createInterface } from 'readline'

const MAX_FILES = 200
const MAX_FILE_BYTES = 50_000_000
const EXCERPT_CHARS = 400

export type SessionMatch = {
  session: string
  date: string
  role: string
  excerpt: string
  score: number
}

type Entry = {
  type?: string
  isMeta?: boolean
  timestamp?: string
  message?: { content?: unknown }
}

function textOf(entry: Entry): string {
  if (entry.isMeta || (entry.type !== 'user' && entry.type !== 'assistant'))
    return ''
  const content = entry.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text')
    .map(block => String(block.text ?? ''))
    .join('\n')
}

function excerptAround(text: string, words: string[]): string {
  const lower = text.toLowerCase()
  const first = Math.min(
    ...words.map(word => lower.indexOf(word)).filter(index => index >= 0),
  )
  const start = Math.max(0, first - EXCERPT_CHARS / 3)
  return text
    .slice(start, start + EXCERPT_CHARS)
    .replace(/\s+/g, ' ')
    .trim()
}

async function searchFile(
  path: string,
  words: string[],
): Promise<SessionMatch | undefined> {
  let best: SessionMatch | undefined
  const lines = createInterface({
    input: createReadStream(path, 'utf8'),
    crlfDelay: Number.POSITIVE_INFINITY,
  })
  for await (const line of lines) {
    const lowerLine = line.toLowerCase()
    if (!words.some(word => lowerLine.includes(word))) continue
    let entry: Entry
    try {
      entry = JSON.parse(line) as Entry
    } catch {
      continue
    }
    const text = textOf(entry)
    if (text.startsWith('<system-reminder>')) continue
    const lower = text.toLowerCase()
    const score = words.filter(word => lower.includes(word)).length
    if (!score || score < (best?.score ?? 0)) continue
    best = {
      session: basename(path, '.jsonl'),
      date: (entry.timestamp ?? '').slice(0, 10),
      role: entry.type ?? '',
      excerpt: excerptAround(text, words),
      score,
    }
  }
  return best
}

export async function searchSessions(
  folder: string,
  query: string,
  limit: number,
  currentSession: string,
): Promise<SessionMatch[]> {
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}_.-]+/u)
        .filter(word => word.length > 1),
    ),
  ]
  if (!words.length) return []
  const names = await readdir(folder).catch(() => [] as string[])
  const files = await Promise.all(
    names
      .filter(name => name.endsWith('.jsonl') && !name.includes(currentSession))
      .map(async name => {
        const path = join(folder, name)
        const { mtimeMs, size } = await stat(path)
        return { path, mtimeMs, size }
      }),
  )
  const recent = files
    .filter(file => file.size <= MAX_FILE_BYTES)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, MAX_FILES)
  const matches: SessionMatch[] = []
  for (const file of recent) {
    const match = await searchFile(file.path, words)
    if (match) matches.push(match)
  }
  return matches
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    .slice(0, limit)
}
