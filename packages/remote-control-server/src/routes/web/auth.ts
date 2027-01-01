import { Hono } from 'hono'
import { validateApiKey } from '../../auth/api-key'
import { extractBearerToken, getUuidFromRequest } from '../../auth/middleware'
import { isIdentifier, readJsonObject } from '../../http/json-body'
import {
  bindWebSession,
  resolveExistingWebSessionId,
  toWebSessionId,
} from '../../services/session'

const app = new Hono()

/** POST /web/bind — Bind a session to a UUID (no-login auth) */
app.post('/bind', async c => {
  const body = await readJsonObject(c)
  const sessionId = body?.sessionId
  const uuid = getUuidFromRequest(c) || body?.uuid

  if (!isIdentifier(sessionId) || !isIdentifier(uuid)) {
    return c.json({ error: 'sessionId and uuid are required' }, 400)
  }

  const hasApiKey = validateApiKey(extractBearerToken(c))
  const result = bindWebSession(sessionId, uuid, hasApiKey)
  if (result === 'not_found') {
    return c.json({ error: 'Session not found' }, 404)
  }
  if (result === 'forbidden') {
    return c.json({ error: 'Session already has an owner' }, 403)
  }

  const resolvedSessionId = resolveExistingWebSessionId(sessionId)!
  return c.json({ ok: true, sessionId: toWebSessionId(resolvedSessionId) })
})

export default app
