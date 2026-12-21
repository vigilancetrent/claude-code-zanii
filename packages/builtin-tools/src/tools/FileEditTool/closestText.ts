const HINT_LINES = 12
const HINT_LINE_CHARS = 200
const MIN_APPLIED_CHARS = 20

function plainCharacters(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, ' ')
}

const lineKey = (line: string) => plainCharacters(line.trimEnd())
const looseKey = (line: string) =>
  plainCharacters(line).replace(/\s+/g, ' ').trim()

function matchesInPlainText(file: string, search: string): string[] {
  const plainFile = plainCharacters(file)
  const plainSearch = plainCharacters(search)
  const found: string[] = []
  let index = plainFile.indexOf(plainSearch)
  while (index !== -1) {
    found.push(file.slice(index, index + search.length))
    index = plainFile.indexOf(plainSearch, index + plainSearch.length)
  }
  return found
}

function matchesByLine(file: string, search: string): string[] {
  const endsWithNewline = search.endsWith('\n')
  const wanted = (endsWithNewline ? search.slice(0, -1) : search)
    .split('\n')
    .map(lineKey)
  const lines = file.split('\n')
  const keys = lines.map(lineKey)
  const found: string[] = []
  for (let start = 0; start + wanted.length <= lines.length; start++) {
    if (!wanted.every((line, offset) => line === keys[start + offset])) continue
    const end = start + wanted.length
    if (endsWithNewline && end === lines.length) continue
    const text = lines.slice(start, end).join('\n')
    found.push(endsWithNewline ? `${text}\n` : text)
  }
  return found
}

export function findCloseMatch(file: string, search: string): string | null {
  if (!search.trim()) return null
  const plain = matchesInPlainText(file, search)
  const found = plain.length ? plain : matchesByLine(file, search)
  return found.length === 1 ? found[0]! : null
}

export function missingTextHint(
  file: string,
  oldText: string,
  newText: string,
): string {
  if (newText.trim().length >= MIN_APPLIED_CHARS && file.includes(newText))
    return 'The new text is already in the file, so this edit may already be applied.'
  const lines = file.split('\n')
  const keys = lines.map(looseKey)
  const wanted = oldText
    .split('\n')
    .map(looseKey)
    .filter(line => /[\p{L}\p{N}]/u.test(line))
  const hits = wanted
    .map(line => keys.indexOf(line))
    .filter(index => index !== -1)
  if (!hits.length || hits.length * 2 < wanted.length)
    return 'No similar text was found. Read the file again before the next edit.'
  const first = Math.min(...hits)
  const shown = lines
    .slice(first, first + Math.min(wanted.length + 2, HINT_LINES))
    .map(
      (line, offset) =>
        `${first + offset + 1}\t${line.slice(0, HINT_LINE_CHARS)}`,
    )
  return `The closest text in the file is:\n${shown.join('\n')}`
}
