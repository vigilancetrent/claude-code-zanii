import { createHash, timingSafeEqual } from 'node:crypto'
import { config } from '../config'

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

/** Validate a raw API key token string */
export function validateApiKey(token: string | undefined): boolean {
  if (!token) return false
  const tokenHash = sha256(token)
  return config.apiKeys.some(key => timingSafeEqual(tokenHash, sha256(key)))
}

export function assertApiKeysConfigured(
  apiKeys: readonly string[],
  allowNoAuth: string | undefined,
): void {
  if (apiKeys.length > 0 || allowNoAuth === '1') return
  throw new Error(
    'RCS_API_KEYS is empty. Set at least one API key, or set RCS_ALLOW_NO_AUTH=1 for local development only.',
  )
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}
