const MIN_TIME_GAIN = 0.1

export type Score = { passed: number; total: number; seconds: number }
export type NoteEdit = {
  op: 'add' | 'replace' | 'delete'
  find?: string
  text?: string
  why?: string
}

export function isBetter(candidate: Score, best: Score): boolean {
  if (candidate.total !== best.total) return false
  if (candidate.passed !== best.passed) return candidate.passed > best.passed
  return candidate.seconds <= best.seconds * (1 - MIN_TIME_GAIN)
}

export function applyNoteEdits(
  notes: string,
  edits: NoteEdit[],
  maxChars: number,
): string | undefined {
  let result = notes.trimEnd()
  for (const edit of edits) {
    const text = edit.text?.trim().replace(/^-\s*/, '')
    if (edit.op === 'add' && text) {
      result += `\n- ${text}`
      continue
    }
    const find = edit.find?.trim().replace(/^-\s*/, '')
    const line = result
      .split('\n')
      .find(candidate => find && candidate.includes(find))
    if (!line) continue
    if (edit.op === 'delete')
      result = result.replace(`${line}\n`, '').replace(`\n${line}`, '')
    if (edit.op === 'replace' && text)
      result = result.replace(line, () => `- ${text}`)
  }
  const changed = `${result}\n`
  return changed.trim() === notes.trim() || changed.length > maxChars
    ? undefined
    : changed
}
