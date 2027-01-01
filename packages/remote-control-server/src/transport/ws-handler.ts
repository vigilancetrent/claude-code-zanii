import type { WSContext } from 'hono/ws'
import { getEventBus } from './event-bus'
import type { SessionEvent } from './event-bus'
import { publishSessionEvent } from '../services/transport'
import { describeContentForLog, log, error as logError } from '../logger'
import { toClientPayload } from './client-payload'
import { config } from '../config'

interface ConnectionEntry {
  unsub: () => void
  keepalive: ReturnType<typeof setInterval>
  ws: WSContext
  openTime: number
  lastClientActivity: number
}
const connectionBySession = new Map<string, ConnectionEntry>()

const SERVER_KEEPALIVE_INTERVAL_MS = (config.wsKeepaliveInterval || 20) * 1000
const CLIENT_SILENCE_KEEPALIVE_INTERVALS = 3
export const CLIENT_ACTIVITY_TIMEOUT_MS =
  SERVER_KEEPALIVE_INTERVAL_MS * CLIENT_SILENCE_KEEPALIVE_INTERVALS
const WS_OPEN_STATE = 1
const WS_CLOSE_NORMAL = 1000
export const WS_CLOSE_REPLACED = 4000
export const WS_CLOSE_REPLACED_REASON = 'replaced by a newer connection'

function toSDKMessage(event: SessionEvent): string {
  return JSON.stringify(toClientPayload(event)) + '\n'
}

function socketIdentity(ws: WSContext): unknown {
  return ws.raw ?? ws
}

function isSameSocket(entry: ConnectionEntry, ws: WSContext): boolean {
  return socketIdentity(entry.ws) === socketIdentity(ws)
}

function releaseConnection(entry: ConnectionEntry): void {
  entry.unsub()
  clearInterval(entry.keepalive)
}

function closeReplacedConnection(
  entry: ConnectionEntry,
  sessionId: string,
): void {
  log(`[WS] Replacing existing connection for session=${sessionId}`)
  releaseConnection(entry)
  try {
    entry.ws.close(WS_CLOSE_REPLACED, WS_CLOSE_REPLACED_REASON)
  } catch (err) {
    logError(`[WS] Failed to close replaced connection:`, err)
  }
}

export function runKeepaliveTick(sessionId: string): void {
  const entry = connectionBySession.get(sessionId)
  if (!entry) return
  const silenceMs = Date.now() - entry.lastClientActivity
  if (silenceMs > CLIENT_ACTIVITY_TIMEOUT_MS) {
    log(
      `[WS] Client inactive for ${Math.round(silenceMs / 1000)}s on session=${sessionId}, closing dead connection`,
    )
    clearInterval(entry.keepalive)
    try {
      entry.ws.close(WS_CLOSE_NORMAL, 'client inactive')
    } catch (err) {
      logError('[WS] Failed to close inactive connection:', err)
    }
    return
  }
  try {
    entry.ws.send('{"type":"keep_alive"}\n')
  } catch {
    clearInterval(entry.keepalive)
  }
}

export function handleWebSocketOpen(ws: WSContext, sessionId: string) {
  log(`[RC-DEBUG] [WS] Open session=${sessionId}`)

  const existing = connectionBySession.get(sessionId)
  if (existing) {
    closeReplacedConnection(existing, sessionId)
  }

  const bus = getEventBus(sessionId)

  const missed = bus.getEventsSince(0)
  if (missed.length > 0) {
    log(`[WS] Replaying ${missed.length} missed event(s)`)
    for (const event of missed) {
      if (ws.readyState !== WS_OPEN_STATE) break
      try {
        ws.send(toSDKMessage(event))
      } catch (err) {
        logError('[WS] replay send error:', err)
        break
      }
    }
  }

  const unsub = bus.subscribe((event: SessionEvent) => {
    if (ws.readyState !== WS_OPEN_STATE) return
    if (event.direction !== 'outbound') return
    try {
      const sdkMsg = toSDKMessage(event)
      log(
        `[RC-DEBUG] [WS] -> bridge (outbound): type=${event.type} ${describeContentForLog(sdkMsg)}`,
      )
      ws.send(sdkMsg)
    } catch (err) {
      logError('[RC-DEBUG] [WS] send error:', err)
    }
  })

  const now = Date.now()
  const entry: ConnectionEntry = {
    unsub,
    keepalive: setInterval(
      () => runKeepaliveTick(sessionId),
      SERVER_KEEPALIVE_INTERVAL_MS,
    ),
    ws,
    openTime: now,
    lastClientActivity: now,
  }
  connectionBySession.set(sessionId, entry)
}

export function handleWebSocketMessage(
  ws: WSContext,
  sessionId: string,
  data: string,
) {
  const entry = connectionBySession.get(sessionId)
  if (entry && isSameSocket(entry, ws)) {
    entry.lastClientActivity = Date.now()
  }
  const lines = data.split('\n').filter(l => l.trim())
  for (const line of lines) {
    try {
      ingestBridgeMessage(sessionId, JSON.parse(line))
    } catch (err) {
      logError('[WS] parse error:', err)
    }
  }
}

export function handleWebSocketClose(
  ws: WSContext,
  sessionId: string,
  code?: number,
  reason?: string,
) {
  const entry = connectionBySession.get(sessionId)
  const ownsEntry = !!entry && isSameSocket(entry, ws)
  const duration = ownsEntry
    ? Math.round((Date.now() - entry.openTime) / 1000)
    : -1

  log(
    `[WS] Close session=${sessionId} code=${code ?? 'none'} reason=${reason || '(none)'} duration=${duration}s`,
  )

  if (!ownsEntry) return
  releaseConnection(entry)
  connectionBySession.delete(sessionId)
}

export function activeConnectionCount(): number {
  return connectionBySession.size
}

/**
 * Derive event type from a child process message that may lack an explicit
 * `type` field. The child's --print --output-format stream-json mode sends:
 *   {"message":{"role":"user",...},"uuid":"..."}       → type "user"
 *   {"message":{"role":"assistant",...},"uuid":"..."}  → type "assistant"
 *   {"subtype":"success","uuid":"...","result":"..."}  → type "result"
 */
function deriveEventType(msg: Record<string, unknown>): string {
  if (msg.type && typeof msg.type === 'string') return msg.type

  // Child process stream-json format: message.role determines type
  const message = msg.message as Record<string, unknown> | undefined
  if (message && typeof message.role === 'string') {
    return message.role // "user", "assistant", "system"
  }

  // Result message
  if (msg.subtype || msg.result !== undefined) return 'result'

  // System/init message
  if (msg.session_id) return 'system'

  return 'unknown'
}

/**
 * Parse a single SDK message from bridge -> publish to EventBus as inbound.
 */
export function ingestBridgeMessage(
  sessionId: string,
  msg: Record<string, unknown>,
) {
  if (msg.type === 'keep_alive') return

  const eventType = deriveEventType(msg)

  log(
    `[RC-DEBUG] [WS] <- bridge (inbound): sessionId=${sessionId} type=${eventType}${msg.uuid ? ` uuid=${msg.uuid}` : ''} ${describeContentForLog(JSON.stringify(msg))}`,
  )

  let payload: unknown

  if (eventType === 'assistant' || eventType === 'partial_assistant') {
    const message = msg.message as Record<string, unknown> | undefined
    const content = message?.content
    // Extract text from content blocks for simple display
    let text = ''
    if (typeof content === 'string') {
      text = content
    } else if (Array.isArray(content)) {
      text = content
        .filter(
          (b: unknown) =>
            b &&
            typeof b === 'object' &&
            'type' in (b as Record<string, unknown>) &&
            (b as Record<string, unknown>).type === 'text',
        )
        .map(
          (b: Record<string, unknown>) =>
            (b as Record<string, unknown>).text || '',
        )
        .join('')
    }
    payload = { message: msg.message, uuid: msg.uuid, content: text }
  } else if (eventType === 'user' || eventType === 'system') {
    payload = {
      message: msg.message,
      uuid: msg.uuid,
      ...(typeof msg.isSynthetic === 'boolean'
        ? { isSynthetic: msg.isSynthetic }
        : {}),
    }
  } else if (eventType === 'control_request') {
    payload = { request_id: msg.request_id, request: msg.request }
  } else if (eventType === 'control_response') {
    payload = { response: msg.response }
  } else if (eventType === 'result' || eventType === 'result_success') {
    payload = { subtype: msg.subtype, uuid: msg.uuid, result: msg.result }
  } else {
    payload = msg
  }

  publishSessionEvent(sessionId, eventType, payload, 'inbound')
}

export function closeAllConnections(): void {
  if (connectionBySession.size === 0) return

  log(
    `[WS] Gracefully closing ${connectionBySession.size} active connection(s)...`,
  )
  for (const entry of connectionBySession.values()) {
    releaseConnection(entry)
    try {
      entry.ws.close(1001, 'server_shutdown')
    } catch (err) {
      logError('[WS] close error during shutdown:', err)
    }
  }
  connectionBySession.clear()
  log('[WS] All connections closed')
}
