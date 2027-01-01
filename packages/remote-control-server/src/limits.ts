const BYTES_PER_MEBIBYTE = 1024 * 1024
const MILLISECONDS_PER_SECOND = 1000

const DEFAULT_WEB_REQUESTS_PER_MINUTE = 300
const DEFAULT_CLOSED_SESSION_RETENTION_SECONDS = 24 * 60 * 60

export const MAX_WEB_BODY_BYTES = BYTES_PER_MEBIBYTE
export const MAX_BRIDGE_BODY_BYTES = 10 * BYTES_PER_MEBIBYTE
export const WEB_RATE_LIMIT_WINDOW_MS = 60 * MILLISECONDS_PER_SECOND
export const WEB_RATE_LIMIT_MAX_REQUESTS = readNonNegativeInteger(
  process.env.RCS_WEB_RATE_LIMIT_PER_MINUTE,
  DEFAULT_WEB_REQUESTS_PER_MINUTE,
)
export const MAX_RATE_LIMIT_CALLERS = 10_000
export const TRUST_PROXY_ADDRESS_HEADER = process.env.RCS_TRUST_PROXY === '1'
export const CLOSED_SESSION_RETENTION_MS =
  readNonNegativeInteger(
    process.env.RCS_CLOSED_SESSION_RETENTION,
    DEFAULT_CLOSED_SESSION_RETENTION_SECONDS,
  ) * MILLISECONDS_PER_SECOND
export const MAX_IDENTIFIER_LENGTH = 128
export const MAX_TITLE_LENGTH = 200
export const MAX_EVENT_TYPE_LENGTH = 64
export const LOGGED_CONTENT_MAX_CHARS = 300
export const LOG_MESSAGE_CONTENT = process.env.RCS_LOG_MESSAGE_CONTENT === '1'

export function readNonNegativeInteger(
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}
