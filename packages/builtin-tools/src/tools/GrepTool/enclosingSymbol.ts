const DEFINITION =
  /^\s*(export\s+)?(default\s+)?(pub(\([^)]*\))?\s+)?(async\s+)?(function\*?\s+\w+|class\s+\w+|interface\s+\w+|struct\s+\w+|enum\s+\w+|trait\s+\w+|impl\b|def\s+\w+|fn\s+\w+|func\s+|(const|let|var)\s+\w+\s*=\s*(async\s*)?(\([^)]*\)\s*(:[^=]+)?=>|function|\w+\s*=>))/
const METHOD =
  /^\s+(public\s+|private\s+|protected\s+|static\s+|async\s+|override\s+|get\s+|set\s+)*(?!if\b|for\b|while\b|switch\b|catch\b|return\b)\w+\s*(<[^>]*>)?\s*\([^)]*\)\s*(:\s*[^{]+)?\{\s*$/
const MATCH_LINE = /^(.+?):(\d+):/
const MAX_FILES = 50

const MAX_OUTLINE_LINES = 200

export function listDefinitions(lines: string[]): string[] {
  return lines
    .flatMap((text, index) =>
      DEFINITION.test(text) || METHOD.test(text)
        ? [`${index + 1}:${text.trimEnd().slice(0, 140)}`]
        : [],
    )
    .slice(0, MAX_OUTLINE_LINES)
}

export function splitMatchLine(
  line: string,
): { file: string; rest: string } | undefined {
  const file = /^((?:[A-Za-z]:)?[^:]+):/.exec(line)?.[1]
  return file ? { file, rest: line.slice(file.length) } : undefined
}

export function foldKnownFiles(
  lines: string[],
  isKnown: (file: string) => boolean,
): string[] {
  const known = new Map<string, string[]>()
  const kept = lines.filter(line => {
    const [, file, number] = MATCH_LINE.exec(line) ?? []
    if (!file || !number || !isKnown(file)) return true
    known.set(file, [...(known.get(file) ?? []), number])
    return false
  })
  return [
    ...kept,
    ...[...known].map(
      ([file, numbers]) =>
        `${file}: you have read this file, matches on lines ${numbers.join(', ')}`,
    ),
  ]
}

export function findEnclosing(
  lines: string[],
  lineNo: number,
): { line: number; text: string } | undefined {
  const indent = (s: string) => s.length - s.trimStart().length
  let limit = Number.POSITIVE_INFINITY
  const own = lines[lineNo - 1] ?? ''
  if (own.trim()) limit = indent(own)
  for (let i = lineNo - 2; i >= 0; i--) {
    const text = lines[i]!
    if (!text.trim()) continue
    const width = indent(text)
    if (width >= limit) continue
    if (DEFINITION.test(text) || METHOD.test(text))
      return { line: i + 1, text: text.trim().slice(0, 120) }
    if (/^\s*\)/.test(text)) {
      limit = width + 1
      continue
    }
    limit = Math.min(limit, width)
    if (width === 0) return undefined
  }
  return undefined
}

export async function addEnclosingSymbols(
  results: string[],
  readLines: (file: string) => Promise<string[] | undefined>,
): Promise<string[]> {
  const cache = new Map<string, string[] | undefined>()
  const last = new Map<string, number>()
  const out: string[] = []
  for (const result of results) {
    const m = MATCH_LINE.exec(result)
    if (m) {
      const [, file, num] = m
      if (!cache.has(file!) && cache.size < MAX_FILES)
        cache.set(file!, await readLines(file!).catch(() => undefined))
      const lines = cache.get(file!)
      const found = lines && findEnclosing(lines, Number(num))
      if (found && last.get(file!) !== found.line) {
        last.set(file!, found.line)
        out.push(`${file}:${found.line}:[in] ${found.text}`)
      }
    }
    out.push(result)
  }
  return out
}
