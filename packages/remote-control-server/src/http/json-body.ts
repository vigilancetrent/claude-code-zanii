import type { Context } from 'hono'
import { MAX_IDENTIFIER_LENGTH } from '../limits'

export type JsonObject = Record<string, unknown>

export async function readJsonObject(c: Context): Promise<JsonObject | null> {
  const body: unknown = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  return body as JsonObject
}

export function isIdentifier(value: unknown): value is string {
  return isBoundedString(value, MAX_IDENTIFIER_LENGTH)
}

export function isBoundedString(
  value: unknown,
  maxLength: number,
): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= maxLength
  )
}

export function isAbsentOr(
  value: unknown,
  check: (value: unknown) => boolean,
): boolean {
  const isAbsent = value === undefined || value === null || value === ''
  return isAbsent || check(value)
}

export function invalidBody(c: Context, message: string) {
  return c.json({ error: { type: 'invalid_request', message } }, 400)
}
