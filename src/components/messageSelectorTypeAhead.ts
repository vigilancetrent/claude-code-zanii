const NAVIGATION_LETTERS = new Set(['j', 'k', 'J', 'K'])

export type TypeAheadKey = {
  ctrl?: boolean
  meta?: boolean
  escape?: boolean
  return?: boolean
  tab?: boolean
  backspace?: boolean
  delete?: boolean
}

export function typeAheadText(
  input: string,
  key: TypeAheadKey,
): string | undefined {
  if (key.ctrl || key.meta || key.escape || key.return || key.tab) return
  if (key.backspace || key.delete) return
  if (input.length === 0 || NAVIGATION_LETTERS.has(input)) return
  if ([...input].some(character => character < ' ' || character === '\x7f'))
    return
  return input
}
