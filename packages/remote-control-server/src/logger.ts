import { LOGGED_CONTENT_MAX_CHARS, LOG_MESSAGE_CONTENT } from './limits'

const isTest =
  process.env.NODE_ENV === 'test' ||
  (typeof Bun !== 'undefined' && !!Bun.env.BUN_TEST)

export function log(...args: unknown[]): void {
  if (!isTest) console.log(...args)
}

export function error(...args: unknown[]): void {
  if (!isTest) console.error(...args)
}

export function describeContentForLog(
  content: string,
  includeContent: boolean = LOG_MESSAGE_CONTENT,
): string {
  const size = `len=${content.length}`
  if (!includeContent) return size
  return `${size} content=${content.slice(0, LOGGED_CONTENT_MAX_CHARS)}`
}

export function stripQueryString(requestLogLine: string): string {
  return requestLogLine.replace(/\?\S*/, '')
}
