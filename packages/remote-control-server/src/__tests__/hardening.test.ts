import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from 'bun:test'
import { Hono } from 'hono'
import {
  applyRequestGuards,
  callerAddress,
  createBodyLimit,
  createRateLimiter,
} from '../http/guards'
import { MAX_WEB_BODY_BYTES } from '../limits'
import { describeContentForLog, stripQueryString } from '../logger'
import { runDisconnectMonitorSweep } from '../services/disconnect-monitor'
import {
  storeBindSession,
  storeCountWorkItems,
  storeCreateEnvironment,
  storeCreateSession,
  storeCreateWorkItem,
  storeGetEnvironment,
  storeGetSession,
  storeGetSessionOwners,
  storeReset,
  storeUpdateEnvironment,
  storeUpdateSession,
} from '../store'
import {
  getAllEventBuses,
  getEventBus,
  removeEventBus,
} from '../transport/event-bus'
import {
  CLIENT_ACTIVITY_TIMEOUT_MS,
  WS_CLOSE_REPLACED,
  activeConnectionCount,
  closeAllConnections,
  handleWebSocketClose,
  handleWebSocketMessage,
  handleWebSocketOpen,
  runKeepaliveTick,
} from '../transport/ws-handler'
import webAuth from '../routes/web/auth'
import webControl from '../routes/web/control'
import webEnvironments from '../routes/web/environments'
import webSessions from '../routes/web/sessions'

const API_KEY_HEADERS = { Authorization: 'Bearer test-api-key' }
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const START_TIME = new Date('2027-01-01T00:00:00Z').getTime()
const ONE_HOUR_MS = 60 * 60 * 1000

interface MockSocket {
  raw: object
  readyState: number
  send: (data: string) => void
  close: (code?: number, reason?: string) => void
  sent: string[]
  closes: { code?: number; reason?: string }[]
}

function createSocket(raw: object = {}): MockSocket {
  const sent: string[] = []
  const closes: { code?: number; reason?: string }[] = []
  return {
    raw,
    readyState: 1,
    send: data => sent.push(data),
    close: (code, reason) => closes.push({ code, reason }),
    sent,
    closes,
  }
}

function asWs(socket: MockSocket) {
  return socket as unknown as Parameters<typeof handleWebSocketOpen>[0]
}

function resetState() {
  closeAllConnections()
  storeReset()
  for (const key of [...getAllEventBuses().keys()]) removeEventBus(key)
}

function createWebApp(): Hono {
  const app = new Hono()
  app.route('/web', webAuth)
  app.route('/web', webSessions)
  app.route('/web', webControl)
  app.route('/web', webEnvironments)
  return app
}

function publishOutbound(sessionId: string) {
  getEventBus(sessionId).publish({
    id: 'event-1',
    sessionId,
    type: 'user',
    payload: { content: 'hello' },
    direction: 'outbound',
  })
}

describe('bridge WebSocket inactivity timer', () => {
  beforeEach(() => {
    resetState()
    setSystemTime(new Date(START_TIME))
  })
  afterEach(() => {
    closeAllConnections()
    setSystemTime()
  })

  test('a client that keeps sending is not closed', () => {
    const socket = createSocket()
    handleWebSocketOpen(asWs(socket), 's1')

    for (let tick = 1; tick <= 10; tick++) {
      setSystemTime(new Date(START_TIME + tick * CLIENT_ACTIVITY_TIMEOUT_MS))
      handleWebSocketMessage(asWs(socket), 's1', '{"type":"keep_alive"}\n')
      runKeepaliveTick('s1')
    }

    expect(socket.closes).toHaveLength(0)
    expect(socket.sent.length).toBe(10)
  })

  test('a silent client is closed after the timeout', () => {
    const socket = createSocket()
    handleWebSocketOpen(asWs(socket), 's1')

    setSystemTime(new Date(START_TIME + CLIENT_ACTIVITY_TIMEOUT_MS))
    runKeepaliveTick('s1')
    expect(socket.closes).toHaveLength(0)

    setSystemTime(new Date(START_TIME + CLIENT_ACTIVITY_TIMEOUT_MS + 1))
    runKeepaliveTick('s1')
    expect(socket.closes).toEqual([{ code: 1000, reason: 'client inactive' }])
  })

  test('activity is matched by the underlying socket, not the wrapper object', () => {
    const raw = {}
    handleWebSocketOpen(asWs(createSocket(raw)), 's1')
    const laterWrapper = createSocket(raw)

    setSystemTime(new Date(START_TIME + CLIENT_ACTIVITY_TIMEOUT_MS))
    handleWebSocketMessage(asWs(laterWrapper), 's1', '{"type":"keep_alive"}\n')
    setSystemTime(new Date(START_TIME + CLIENT_ACTIVITY_TIMEOUT_MS + 5000))
    runKeepaliveTick('s1')

    handleWebSocketClose(asWs(createSocket(raw)), 's1')
    expect(activeConnectionCount()).toBe(0)
  })
})

describe('bridge WebSocket replacement', () => {
  beforeEach(resetState)
  afterEach(closeAllConnections)

  test('the replaced socket is closed with the replacement code', () => {
    const first = createSocket()
    const second = createSocket()
    handleWebSocketOpen(asWs(first), 's1')
    handleWebSocketOpen(asWs(second), 's1')

    expect(first.closes).toHaveLength(1)
    expect(first.closes[0].code).toBe(WS_CLOSE_REPLACED)
    expect(second.closes).toHaveLength(0)
    expect(activeConnectionCount()).toBe(1)
  })

  test('the close of a replaced socket leaves the live connection subscribed', () => {
    const first = createSocket()
    const second = createSocket()
    handleWebSocketOpen(asWs(first), 's1')
    handleWebSocketOpen(asWs(second), 's1')
    handleWebSocketClose(asWs(first), 's1', WS_CLOSE_REPLACED)

    publishOutbound('s1')

    expect(second.sent).toHaveLength(1)
    expect(first.sent).toHaveLength(0)
    expect(activeConnectionCount()).toBe(1)
  })

  test('closing the live socket removes its own connection', () => {
    const socket = createSocket()
    handleWebSocketOpen(asWs(socket), 's1')
    handleWebSocketClose(asWs(socket), 's1', 1000)

    publishOutbound('s1')

    expect(socket.sent).toHaveLength(0)
    expect(activeConnectionCount()).toBe(0)
  })
})

describe('web environment ownership', () => {
  let app: Hono
  beforeEach(() => {
    resetState()
    app = createWebApp()
  })

  test('a caller with a made-up ID sees no unowned or foreign environments', async () => {
    storeCreateEnvironment({ secret: 's', machineName: 'unowned' })
    storeCreateEnvironment({
      secret: 's',
      machineName: 'other',
      username: 'bob',
    })

    const res = await app.request('/web/environments?uuid=made-up')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })

  test('a caller sees the environments it owns', async () => {
    storeCreateEnvironment({
      secret: 's',
      machineName: 'mine',
      username: 'alice',
    })
    storeCreateEnvironment({
      secret: 's',
      machineName: 'other',
      username: 'bob',
    })

    const res = await app.request('/web/environments', {
      headers: { 'X-UUID': 'alice' },
    })
    const environments = (await res.json()) as { machine_name: string }[]
    expect(environments.map(e => e.machine_name)).toEqual(['mine'])
  })

  test('unowned environments need a valid API key', async () => {
    storeCreateEnvironment({ secret: 's', machineName: 'unowned' })
    storeCreateEnvironment({
      secret: 's',
      machineName: 'other',
      username: 'bob',
    })

    const res = await app.request('/web/environments?uuid=alice', {
      headers: API_KEY_HEADERS,
    })
    const environments = (await res.json()) as { machine_name: string }[]
    expect(environments.map(e => e.machine_name)).toEqual(['unowned'])
  })

  test('a session cannot be started on an environment the caller cannot reach', async () => {
    const unowned = storeCreateEnvironment({ secret: 's' })
    const foreign = storeCreateEnvironment({ secret: 's', username: 'bob' })

    for (const environment of [unowned, foreign]) {
      const res = await app.request('/web/sessions?uuid=made-up', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ environment_id: environment.id }),
      })
      expect(res.status).toBe(403)
    }
    expect(storeCountWorkItems()).toBe(0)
  })

  test('a session starts on an unowned environment with an API key', async () => {
    const environment = storeCreateEnvironment({ secret: 's' })
    const res = await app.request('/web/sessions?uuid=alice', {
      method: 'POST',
      headers: { ...JSON_HEADERS, ...API_KEY_HEADERS },
      body: JSON.stringify({ environment_id: environment.id }),
    })
    expect(res.status).toBe(200)
    expect(storeCountWorkItems()).toBe(1)
  })
})

describe('web route body checks', () => {
  let app: Hono
  beforeEach(() => {
    resetState()
    app = createWebApp()
  })

  function post(path: string, body: string) {
    return app.request(path, { method: 'POST', headers: JSON_HEADERS, body })
  }

  test('POST /web/sessions rejects bad JSON and wrong field types', async () => {
    const badBodies = [
      'not json',
      '[]',
      JSON.stringify({ title: 42 }),
      JSON.stringify({ title: 'x'.repeat(201) }),
      JSON.stringify({ environment_id: { id: 1 } }),
      JSON.stringify({ permission_mode: ['default'] }),
    ]
    for (const body of badBodies) {
      const res = await post('/web/sessions?uuid=alice', body)
      expect(res.status).toBe(400)
    }
  })

  test('event and control routes reject a body that is not an object or has a bad type', async () => {
    const session = storeCreateSession({})
    storeBindSession(session.id, 'alice')

    for (const route of ['events', 'control']) {
      for (const body of ['nope', '"text"', JSON.stringify({ type: 7 })]) {
        const res = await post(
          `/web/sessions/${session.id}/${route}?uuid=alice`,
          body,
        )
        expect(res.status).toBe(400)
      }
    }
    expect(getEventBus(session.id).getEventsSince(0)).toHaveLength(0)
  })

  test('the ID is accepted from the X-UUID header on bind and on session routes', async () => {
    const session = storeCreateSession({})
    const bind = await app.request('/web/bind', {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'X-UUID': 'alice' },
      body: JSON.stringify({ sessionId: session.id }),
    })
    expect(bind.status).toBe(200)

    const detail = await app.request(`/web/sessions/${session.id}`, {
      headers: { 'X-UUID': 'alice' },
    })
    expect(detail.status).toBe(200)
  })
})

describe('request guards', () => {
  function guardedApp(): Hono {
    const app = new Hono()
    applyRequestGuards(app)
    app.post('/web/echo', async c => c.json(await c.req.json()))
    app.post('/v1/echo', async c => c.json(await c.req.json()))
    app.get('/web/boom', () => {
      throw new Error('secret detail')
    })
    return app
  }

  test('a web body over the limit gets 413', async () => {
    const res = await guardedApp().request('/web/echo', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ padding: 'x'.repeat(MAX_WEB_BODY_BYTES) }),
    })
    expect(res.status).toBe(413)
    expect(((await res.json()) as { error: { type: string } }).error.type).toBe(
      'payload_too_large',
    )
  })

  test('a body without a declared length is still limited', async () => {
    const app = new Hono()
    app.use('*', createBodyLimit(10))
    app.post('/', async c => c.text(await c.req.text()))
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(50)))
        controller.close()
      },
    })
    const res = await app.request('/', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit)
    expect(res.status).toBe(413)
  })

  test('bridge routes allow a body larger than the web limit', async () => {
    const res = await guardedApp().request('/v1/echo', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ padding: 'x'.repeat(MAX_WEB_BODY_BYTES) }),
    })
    expect(res.status).toBe(200)
  })

  test('bad JSON gets 400 and an unexpected error gets 500 without internals', async () => {
    const app = guardedApp()
    const badJson = await app.request('/web/echo', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{',
    })
    expect(badJson.status).toBe(400)

    const boom = await app.request('/web/boom')
    expect(boom.status).toBe(500)
    expect(await boom.text()).not.toContain('secret detail')
  })

  test('the rate limiter answers 429 per caller and resets each window', async () => {
    let currentTime = 0
    const app = new Hono()
    app.use(
      '*',
      createRateLimiter({
        maxRequests: 2,
        windowMs: 1000,
        callerOf: c => c.req.header('X-Caller') ?? 'none',
        now: () => currentTime,
      }),
    )
    app.get('/', c => c.text('ok'))
    const call = (caller: string) =>
      app.request('/', { headers: { 'X-Caller': caller } })

    expect((await call('a')).status).toBe(200)
    expect((await call('a')).status).toBe(200)
    const limited = await call('a')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('1')
    expect((await call('b')).status).toBe(200)

    currentTime = 1000
    expect((await call('a')).status).toBe(200)
  })

  test('the rate limiter refuses new callers once its table is full', async () => {
    const app = new Hono()
    app.use(
      '*',
      createRateLimiter({
        maxRequests: 5,
        windowMs: 1000,
        callerOf: c => c.req.header('X-Caller') ?? 'none',
        now: () => 0,
        maxCallers: 1,
      }),
    )
    app.get('/', c => c.text('ok'))
    expect(
      (await app.request('/', { headers: { 'X-Caller': 'a' } })).status,
    ).toBe(200)
    expect(
      (await app.request('/', { headers: { 'X-Caller': 'b' } })).status,
    ).toBe(429)
  })

  test('a limit of zero switches the rate limiter off', async () => {
    const app = new Hono()
    app.use('*', createRateLimiter({ maxRequests: 0, windowMs: 1000 }))
    app.get('/', c => c.text('ok'))
    for (let i = 0; i < 5; i++) {
      expect((await app.request('/')).status).toBe(200)
    }
  })

  test('the forwarded address is used only when the proxy is trusted', async () => {
    const app = new Hono()
    app.get('/trusted', c => c.text(callerAddress(c, true)))
    app.get('/untrusted', c => c.text(callerAddress(c, false)))
    const headers = { 'X-Forwarded-For': '203.0.113.9, 10.0.0.1' }
    expect(await (await app.request('/trusted', { headers })).text()).toBe(
      '203.0.113.9',
    )
    expect(await (await app.request('/untrusted', { headers })).text()).toBe(
      'unknown',
    )
  })
})

describe('log content', () => {
  test('content is left out unless logging is switched on', () => {
    expect(describeContentForLog('my password', false)).toBe('len=11')
    expect(describeContentForLog('my password', true)).toBe(
      'len=11 content=my password',
    )
  })

  test('the query string is removed from request log lines', () => {
    expect(stripQueryString('<-- GET /web/sessions?uuid=abc-123')).toBe(
      '<-- GET /web/sessions',
    )
    expect(stripQueryString('--> GET /web/sessions?uuid=abc-123 200 3ms')).toBe(
      '--> GET /web/sessions 200 3ms',
    )
    expect(stripQueryString('<-- GET /health')).toBe('<-- GET /health')
  })
})

describe('removal of closed sessions', () => {
  beforeEach(resetState)

  test('a session closed for longer than the retention time is removed with its owners, events and work items', () => {
    const environment = storeCreateEnvironment({ secret: 's' })
    const session = storeCreateSession({ environmentId: environment.id })
    storeBindSession(session.id, 'alice')
    storeCreateWorkItem({
      environmentId: environment.id,
      sessionId: session.id,
      secret: 's',
    })
    getEventBus(session.id)
    storeUpdateSession(session.id, { status: 'archived' })
    const closedAt = Date.now()

    runDisconnectMonitorSweep(closedAt + ONE_HOUR_MS - 1, ONE_HOUR_MS)
    expect(storeGetSession(session.id)).toBeDefined()

    runDisconnectMonitorSweep(closedAt + ONE_HOUR_MS + 1000, ONE_HOUR_MS)
    expect(storeGetSession(session.id)).toBeUndefined()
    expect(storeGetSessionOwners(session.id)).toBeUndefined()
    expect(storeCountWorkItems()).toBe(0)
    expect(getAllEventBuses().has(session.id)).toBe(false)
  })

  test('an open session is kept', () => {
    const session = storeCreateSession({})
    runDisconnectMonitorSweep(Date.now() + 1000, 0)
    expect(storeGetSession(session.id)).toBeDefined()
  })

  test('an environment that stayed deregistered is removed once it has no sessions', () => {
    const gone = storeCreateEnvironment({ secret: 's' })
    const active = storeCreateEnvironment({ secret: 's' })
    storeUpdateEnvironment(gone.id, { status: 'deregistered' })

    runDisconnectMonitorSweep(Date.now() + 1000, 0)

    expect(storeGetEnvironment(gone.id)).toBeUndefined()
    expect(storeGetEnvironment(active.id)).toBeDefined()
  })
})
