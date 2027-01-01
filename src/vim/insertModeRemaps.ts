export type InsertModeRemaps = Readonly<Record<string, string>>

export const INSERT_REMAP_WINDOW_MS = 1000

const ESCAPE_TARGET = 'escape'

export function completesEscapeRemap(
  remaps: InsertModeRemaps | undefined,
  previousChar: string | null,
  currentChar: string,
): boolean {
  if (!remaps || previousChar === null) return false
  const sequence = previousChar + currentChar
  return Object.hasOwn(remaps, sequence) && remaps[sequence] === ESCAPE_TARGET
}
