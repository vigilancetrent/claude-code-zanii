import { findActualString } from './utils.js'

export const LINE_NUMBERS_NOTE = 'matched after removing line numbers'
export const INDENTATION_NOTE = 'matched with different indentation'

export type MatchedEdit = {
  oldString: string
  newString: string
  note?: string
}

const READ_LINE_PREFIX = /^ *(\d+)(?:\t|→|$)/
const LEADING_WHITESPACE = /^[ \t]*/
const COMMENT_CONTINUATION = /^ *\*/

function countOf(file: string, text: string): number {
  return file.split(text).length - 1
}

function splitLines(text: string): {
  lines: string[]
  endsWithNewline: boolean
} {
  const endsWithNewline = text.endsWith('\n')
  return {
    lines: (endsWithNewline ? text.slice(0, -1) : text).split('\n'),
    endsWithNewline,
  }
}

export function stripLineNumbers(
  text: string,
  mustBeConsecutive: boolean,
): string | null {
  const { lines, endsWithNewline } = splitLines(text)
  const numbers: number[] = []
  const stripped: string[] = []
  for (const line of lines) {
    const prefix = READ_LINE_PREFIX.exec(line)
    if (!prefix) return null
    numbers.push(Number(prefix[1]))
    stripped.push(line.slice(prefix[0].length))
  }
  const isConsecutive = numbers.every(
    (number, index) => number === numbers[0]! + index,
  )
  if (mustBeConsecutive && !isConsecutive) return null
  return stripped.join('\n') + (endsWithNewline ? '\n' : '')
}

function repairLineNumbers(
  file: string,
  oldString: string,
  newString: string,
): MatchedEdit | null {
  const strippedOld = stripLineNumbers(oldString, true)
  if (!strippedOld?.trim()) return null
  const found = findActualString(file, strippedOld)
  if (!found || countOf(file, found) !== 1) return null
  return {
    oldString: found,
    newString: stripLineNumbers(newString, false) ?? newString,
    note: LINE_NUMBERS_NOTE,
  }
}

const indentOf = (line: string) => LEADING_WHITESPACE.exec(line)![0]

function smallestStep(indents: string[]): number | undefined {
  const lengths = [
    ...new Set([
      0,
      ...indents.filter(indent => !indent.includes('\t')).map(i => i.length),
    ]),
  ].sort((a, b) => a - b)
  const steps = lengths
    .slice(1)
    .map((length, index) => length - lengths[index]!)
  return steps.length > 0 ? Math.min(...steps) : undefined
}

type IndentStyle = {
  known: Map<string, string>
  fileUsesTabs: boolean
  modelStep: number | undefined
  fileStep: number | undefined
}

function indentStyleOf(
  fileLines: string[],
  blockLines: string[],
  oldLines: string[],
  newLines: string[],
): IndentStyle {
  const known = new Map<string, string>()
  oldLines.forEach((line, index) => {
    const modelIndent = indentOf(line)
    if (line.trim() && !known.has(modelIndent))
      known.set(modelIndent, indentOf(blockLines[index]!))
  })
  const blockIndents = [...known.values()].join('')
  const tabLines = fileLines.filter(line => line.startsWith('\t')).length
  const spaceLines = fileLines.filter(line => line.startsWith('  ')).length
  const fileUsesTabs = blockIndents.includes('\t')
    ? true
    : blockIndents.includes(' ')
      ? false
      : tabLines > spaceLines
  return {
    known,
    fileUsesTabs,
    modelStep: smallestStep(
      [...oldLines, ...newLines].filter(line => line.trim()).map(indentOf),
    ),
    fileStep: smallestStep(
      fileLines
        .filter(line => line.trim() && !COMMENT_CONTINUATION.test(line))
        .map(indentOf),
    ),
  }
}

function convertExtraIndent(extra: string, style: IndentStyle): string {
  if (extra === '') return ''
  const tabs = extra.split('\t').length - 1
  const spaces = extra.length - tabs
  const modelStep = style.modelStep ?? (spaces || 1)
  const fileStep = style.fileStep ?? modelStep
  if (!style.fileUsesTabs && tabs === 0 && modelStep === fileStep) return extra
  const levels = Math.max(1, tabs + Math.round(spaces / modelStep))
  return (style.fileUsesTabs ? '\t' : ' '.repeat(fileStep)).repeat(levels)
}

function fileIndentFor(modelIndent: string, style: IndentStyle): string {
  const exact = style.known.get(modelIndent)
  if (exact !== undefined) return exact
  const shallower = [...style.known.keys()]
    .filter(known => modelIndent.startsWith(known))
    .sort((a, b) => b.length - a.length)[0]
  if (shallower !== undefined)
    return (
      style.known.get(shallower)! +
      convertExtraIndent(modelIndent.slice(shallower.length), style)
    )
  const deeper = [...style.known.keys()]
    .filter(known => known.startsWith(modelIndent))
    .sort((a, b) => a.length - b.length)[0]
  if (deeper === undefined) return convertExtraIndent(modelIndent, style)
  const fileIndent = style.known.get(deeper)!
  const removed = convertExtraIndent(deeper.slice(modelIndent.length), style)
  return fileIndent.endsWith(removed)
    ? fileIndent.slice(0, fileIndent.length - removed.length)
    : ''
}

function reindent(text: string, style: IndentStyle): string {
  return text
    .split('\n')
    .map(line => {
      if (!line.trim()) return line
      const modelIndent = indentOf(line)
      return fileIndentFor(modelIndent, style) + line.slice(modelIndent.length)
    })
    .join('\n')
}

function blockStarts(fileLines: string[], wanted: string[]): number[] {
  const keys = fileLines.map(line => line.trim())
  const starts: number[] = []
  for (let start = 0; start + wanted.length <= keys.length; start++)
    if (wanted.every((key, offset) => key === keys[start + offset]))
      starts.push(start)
  return starts
}

function repairIndentation(
  file: string,
  oldString: string,
  newString: string,
): MatchedEdit | null {
  const { lines: oldLines, endsWithNewline } = splitLines(oldString)
  const fileLines = file.split('\n')
  const starts = blockStarts(
    fileLines,
    oldLines.map(line => line.trim()),
  )
  if (starts.length !== 1) return null
  const start = starts[0]!
  const end = start + oldLines.length
  const hasLineAfter = end < fileLines.length
  if (endsWithNewline && !hasLineAfter) return null
  const blockLines = fileLines.slice(start, end)
  const style = indentStyleOf(
    fileLines,
    blockLines,
    oldLines,
    newString.split('\n'),
  )
  const before = start > 0 ? '\n' : ''
  const after = !endsWithNewline && hasLineAfter ? '\n' : ''
  const matchedOld = `${before}${blockLines.join('\n')}${endsWithNewline ? '\n' : after}`
  const isRemoval = newString === ''
  const matchedNew = isRemoval
    ? after || endsWithNewline
      ? before
      : ''
    : `${before}${reindent(newString, style)}${after}`
  if (countOf(file, matchedOld) !== 1 || matchedOld === matchedNew) return null
  return {
    oldString: matchedOld,
    newString: matchedNew,
    note: INDENTATION_NOTE,
  }
}

export function matchEdit(
  file: string,
  oldString: string,
  newString: string,
): MatchedEdit | null {
  const found = findActualString(file, oldString)
  if (found) return { oldString: found, newString }
  if (!oldString.trim()) return null
  return (
    repairLineNumbers(file, oldString, newString) ??
    repairIndentation(file, oldString, newString)
  )
}

export function matchNoteLine(note: string | undefined): string {
  return note
    ? `\nNote: ${note}. Next time copy old_string exactly as it is in the file, without line numbers and with the same indentation.`
    : ''
}
