const TRAILING_ENTERS = /\r+$/

export function isCoalescedEnter(input: string): boolean {
  if (input.length < 2) return false
  const match = TRAILING_ENTERS.exec(input)
  if (!match) return false
  const body = input.slice(0, match.index)
  if (body.includes('\r')) return false
  if (body.length === 0) return match[0].length > 1
  return !body.endsWith('\\')
}

export function stripCoalescedEnters(input: string): string {
  return isCoalescedEnter(input) ? input.replace(TRAILING_ENTERS, '') : input
}
