import { log, error as logError } from '../../logger'
import { Hono } from 'hono'
import { uuidAuth } from '../../auth/middleware'
import { getAutomationStateSnapshot } from '../../services/automationState'
import {
  createSession,
  getSession,
  isSessionClosedStatus,
  listWebSessionSummariesByOwnerUuid,
  listWebSessionsByOwnerUuid,
  resolveOwnedWebSessionId,
  toWebSessionResponse,
} from '../../services/session'
import { storeBindSession, storeGetSessionWorker } from '../../store'
import { createWorkItem } from '../../services/work-dispatch'
import { canUseWebEnvironment } from '../../services/environment'
import {
  invalidBody,
  isAbsentOr,
  isBoundedString,
  isIdentifier,
  readJsonObject,
} from '../../http/json-body'
import type { JsonObject } from '../../http/json-body'
import { MAX_TITLE_LENGTH } from '../../limits'
import { createSSEStream } from '../../transport/sse-writer'
import { getEventBus } from '../../transport/event-bus'

const app = new Hono()

interface CreateSessionBody {
  title?: string | null
  environment_id?: string | null
  permission_mode?: string | null
}

function isCreateSessionBody(
  body: JsonObject,
): body is JsonObject & CreateSessionBody {
  return (
    isAbsentOr(body.title, title => isBoundedString(title, MAX_TITLE_LENGTH)) &&
    isAbsentOr(body.environment_id, isIdentifier) &&
    isAbsentOr(body.permission_mode, isIdentifier)
  )
}

/** POST /web/sessions — Create a session from web UI */
app.post('/sessions', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const body = await readJsonObject(c)
  if (!body || !isCreateSessionBody(body)) {
    return invalidBody(
      c,
      'Body must be an object with optional string title, environment_id and permission_mode',
    )
  }
  const environmentId = body.environment_id || null
  if (
    environmentId &&
    !canUseWebEnvironment(environmentId, uuid, c.get('hasApiKey') === true)
  ) {
    return c.json(
      { error: { type: 'forbidden', message: 'Environment not available' } },
      403,
    )
  }

  const session = createSession({
    environment_id: environmentId,
    title: body.title || 'New Session',
    source: 'web',
    permission_mode: body.permission_mode || 'default',
  })

  storeBindSession(session.id, uuid)

  if (environmentId) {
    try {
      await createWorkItem(environmentId, session.id)
    } catch (err) {
      logError(`[RCS] Failed to create work item: ${(err as Error).message}`)
    }
  }

  return c.json(session, 200)
})

/** GET /web/sessions — List sessions owned by the requesting UUID */
app.get('/sessions', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const sessions = listWebSessionsByOwnerUuid(uuid, c.get('hasApiKey'))
  return c.json(sessions, 200)
})

/** GET /web/sessions/all — List sessions owned by the requesting UUID (unowned sessions excluded) */
app.get('/sessions/all', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const sessions = listWebSessionSummariesByOwnerUuid(uuid, c.get('hasApiKey'))
  return c.json(sessions, 200)
})

/** GET /web/sessions/:id — Session detail */
app.get('/sessions/:id', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const sessionId = resolveOwnedWebSessionId(
    c.req.param('id')!,
    uuid,
    c.get('hasApiKey'),
  )
  if (!sessionId) {
    return c.json(
      { error: { type: 'forbidden', message: 'Not your session' } },
      403,
    )
  }
  const session = getSession(sessionId)
  if (!session) {
    return c.json(
      { error: { type: 'not_found', message: 'Session not found' } },
      404,
    )
  }
  const worker = storeGetSessionWorker(sessionId)
  const automationState = getAutomationStateSnapshot(worker?.externalMetadata)
  const response = toWebSessionResponse(session)
  return c.json(
    automationState === undefined
      ? response
      : { ...response, automation_state: automationState },
    200,
  )
})

/** GET /web/sessions/:id/history — Historical events for session */
app.get('/sessions/:id/history', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const sessionId = resolveOwnedWebSessionId(
    c.req.param('id')!,
    uuid,
    c.get('hasApiKey'),
  )
  if (!sessionId) {
    return c.json(
      { error: { type: 'forbidden', message: 'Not your session' } },
      403,
    )
  }
  const session = getSession(sessionId)
  if (!session) {
    return c.json(
      { error: { type: 'not_found', message: 'Session not found' } },
      404,
    )
  }

  const bus = getEventBus(sessionId)
  const events = bus.getEventsSince(0)
  return c.json({ events }, 200)
})

/** SSE /web/sessions/:id/events — Real-time event stream */
app.get('/sessions/:id/events', uuidAuth, async c => {
  const uuid = c.get('uuid')!
  const sessionId = resolveOwnedWebSessionId(
    c.req.param('id')!,
    uuid,
    c.get('hasApiKey'),
  )
  if (!sessionId) {
    return c.json(
      { error: { type: 'forbidden', message: 'Not your session' } },
      403,
    )
  }
  const session = getSession(sessionId)
  if (!session) {
    return c.json(
      { error: { type: 'not_found', message: 'Session not found' } },
      404,
    )
  }
  if (isSessionClosedStatus(session.status)) {
    return c.json(
      {
        error: {
          type: 'session_closed',
          message: `Session is ${session.status}`,
        },
      },
      409,
    )
  }

  const lastEventId = c.req.header('Last-Event-ID')
  const fromSeqNum = lastEventId ? parseInt(lastEventId, 10) : 0
  return createSSEStream(c, sessionId, fromSeqNum)
})

export default app
