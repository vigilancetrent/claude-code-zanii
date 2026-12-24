export const DOUBLE_SUBMIT_GUARD_MS = 300

export type LastSubmit = { text: string; at: number }

export function isRepeatedSubmit(
  last: LastSubmit,
  text: string,
  now: number,
  isSlashCommandSubmit: boolean,
): boolean {
  if (isSlashCommandSubmit || text === '') return false
  return text === last.text && now - last.at < DOUBLE_SUBMIT_GUARD_MS
}
