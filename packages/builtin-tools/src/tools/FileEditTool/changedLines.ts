const MAX_LINES = 40
const MAX_LINE_CHARS = 300

type Hunk = { newStart: number; lines: string[] }

export function formatChangedLines(hunks: Hunk[]): string {
  const shown: string[] = []
  for (const hunk of hunks) {
    let lineNumber = hunk.newStart
    if (shown.length) shown.push('...')
    for (const line of hunk.lines) {
      if (line.startsWith('-') || line.startsWith('\\')) continue
      shown.push(`${lineNumber}\t${line.slice(1, MAX_LINE_CHARS)}`)
      lineNumber++
    }
  }
  return shown.length > MAX_LINES
    ? [...shown.slice(0, MAX_LINES), '... more changed lines'].join('\n')
    : shown.join('\n')
}
