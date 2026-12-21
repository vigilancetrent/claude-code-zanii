const CONNECTION_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
])
const CERTIFICATE = /certificate|self[- ]signed|CERT_|ERR_TLS/i
const CONNECTION_TEXT =
  /fetch failed|terminated|connection error|socket|other side closed|unable to connect/i
const OUT_OF_CREDIT =
  /insufficient_quota|current quota|credit balance|billing|usage limit/i
const MAX_TRIES_BY_STATUS: Record<number, number> = {
  408: 3,
  429: 4,
  500: 2,
  502: 6,
  503: 6,
  504: 3,
  529: 6,
}
const TIMEOUT_TRIES = 2
const FIRST_DELAY_MS = 2_000
const MAX_DELAY_MS = 30_000
const MAX_RETRY_AFTER_MS = 60_000
export const CONNECTION_WINDOW_MS = 2 * 60_000
export const UNATTENDED_CONNECTION_WINDOW_MS = 30 * 60_000

type RequestError = {
  name?: string
  message?: string
  status?: number
  code?: string
  cause?: unknown
  headers?: { get?: (name: string) => string | null }
}

export type RetryContext = {
  tries: number
  elapsedMs: number
  unattended: boolean
}

export class RetryableRequestError extends Error {
  constructor(readonly original: unknown) {
    super(original instanceof Error ? original.message : String(original))
  }
}

function errorChain(error: unknown): RequestError[] {
  const chain: RequestError[] = []
  let current = error
  while (current && typeof current === 'object' && chain.length < 5) {
    chain.push(current as RequestError)
    current = (current as RequestError).cause
  }
  return chain
}

function isConnectionError(chain: RequestError[]): boolean {
  if (chain.some(error => CERTIFICATE.test(`${error.code} ${error.message}`)))
    return false
  return chain.some(
    error =>
      CONNECTION_CODES.has(error.code ?? '') ||
      (error.status === undefined && CONNECTION_TEXT.test(error.message ?? '')),
  )
}

function retryAfterMs(error: RequestError): number | undefined {
  const seconds = Number(error.headers?.get?.('retry-after'))
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
    : undefined
}

function backoffMs(tries: number): number {
  return Math.min(FIRST_DELAY_MS * 2 ** (tries - 1), MAX_DELAY_MS)
}

export function retryDelayMs(
  error: unknown,
  { tries, elapsedMs, unattended }: RetryContext,
): number | undefined {
  const chain = errorChain(error)
  const top = chain[0]
  const wasAborted = chain.some(item =>
    /abort/i.test(`${item.name} ${item.message}`),
  )
  if (!top || wasAborted) return undefined
  if (top.status === undefined && /timed out/i.test(top.message ?? ''))
    return tries < TIMEOUT_TRIES ? backoffMs(tries) : undefined
  if (top.status !== undefined) {
    if (OUT_OF_CREDIT.test(top.message ?? '')) return undefined
    if (tries >= (MAX_TRIES_BY_STATUS[top.status] ?? 0)) return undefined
    return Math.max(backoffMs(tries), retryAfterMs(top) ?? 0)
  }
  if (!isConnectionError(chain)) return undefined
  const delay = backoffMs(tries)
  const window = unattended
    ? UNATTENDED_CONNECTION_WINDOW_MS
    : CONNECTION_WINDOW_MS
  return elapsedMs + delay <= window ? delay : undefined
}

export function isRateLimited(error: unknown): boolean {
  return (error as RequestError | undefined)?.status === 429
}
