import type { Context, Hono, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getConnInfo } from 'hono/bun'
import { error as logError } from '../logger'
import {
  MAX_BRIDGE_BODY_BYTES,
  MAX_RATE_LIMIT_CALLERS,
  MAX_WEB_BODY_BYTES,
  TRUST_PROXY_ADDRESS_HEADER,
  WEB_RATE_LIMIT_MAX_REQUESTS,
  WEB_RATE_LIMIT_WINDOW_MS,
} from '../limits'

const UNKNOWN_CALLER = 'unknown'

function bodyTooLarge(c: Context) {
  return c.json(
    {
      error: { type: 'payload_too_large', message: 'Request body too large' },
    },
    413,
  )
}

export function createBodyLimit(maxBytes: number): MiddlewareHandler {
  return bodyLimit({ maxSize: maxBytes, onError: bodyTooLarge })
}

export function callerAddress(
  c: Context,
  trustProxyHeader: boolean = TRUST_PROXY_ADDRESS_HEADER,
): string {
  if (trustProxyHeader) {
    const forwarded = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim()
    if (forwarded) return forwarded
  }
  try {
    return getConnInfo(c).remote.address ?? UNKNOWN_CALLER
  } catch {
    return UNKNOWN_CALLER
  }
}

export interface RateLimiterOptions {
  maxRequests: number
  windowMs: number
  callerOf?: (c: Context) => string
  now?: () => number
  maxCallers?: number
}

export function createRateLimiter(
  options: RateLimiterOptions,
): MiddlewareHandler {
  const callerOf = options.callerOf ?? callerAddress
  const now = options.now ?? Date.now
  const maxCallers = options.maxCallers ?? MAX_RATE_LIMIT_CALLERS
  const requestCounts = new Map<string, number>()
  let windowStartedAt = now()

  return async (c, next) => {
    if (options.maxRequests === 0) {
      await next()
      return
    }

    const currentTime = now()
    if (currentTime - windowStartedAt >= options.windowMs) {
      requestCounts.clear()
      windowStartedAt = currentTime
    }

    const caller = callerOf(c)
    const isNewCaller = !requestCounts.has(caller)
    if (isNewCaller && requestCounts.size >= maxCallers) {
      return tooManyRequests(
        c,
        windowStartedAt + options.windowMs - currentTime,
      )
    }

    const count = (requestCounts.get(caller) ?? 0) + 1
    requestCounts.set(caller, count)
    if (count > options.maxRequests) {
      return tooManyRequests(
        c,
        windowStartedAt + options.windowMs - currentTime,
      )
    }
    await next()
  }
}

function tooManyRequests(c: Context, retryAfterMs: number) {
  c.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))))
  return c.json(
    { error: { type: 'rate_limited', message: 'Too many requests' } },
    429,
  )
}

export function handleRouteError(err: Error, c: Context) {
  if (err instanceof SyntaxError) {
    return c.json(
      { error: { type: 'invalid_json', message: 'Request body is not JSON' } },
      400,
    )
  }
  logError(`[RCS] Unhandled error on ${c.req.method} ${c.req.path}:`, err)
  return c.json(
    { error: { type: 'internal_error', message: 'Internal server error' } },
    500,
  )
}

export function applyRequestGuards(app: Hono): void {
  app.onError(handleRouteError)
  app.use(
    '/web/*',
    createRateLimiter({
      maxRequests: WEB_RATE_LIMIT_MAX_REQUESTS,
      windowMs: WEB_RATE_LIMIT_WINDOW_MS,
    }),
  )
  app.use('/web/*', createBodyLimit(MAX_WEB_BODY_BYTES))
  for (const bridgePath of ['/v1/*', '/v2/*', '/acp/*']) {
    app.use(bridgePath, createBodyLimit(MAX_BRIDGE_BODY_BYTES))
  }
}
