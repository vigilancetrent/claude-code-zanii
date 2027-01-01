import { describe, expect, test } from 'bun:test'
import type { ProcessManager } from '../manager/manager.js'
import { createApp } from '../manager/routes.js'

const TOKEN = 'manager-test-token'
const AUTH_HEADERS = { Authorization: `Bearer ${TOKEN}` }

function createTestApp() {
  const created: Array<{ group: string; command: string }> = []
  const fakeManager = {
    list: () => [],
    get: () => undefined,
    create: (group: string, command: string) => {
      created.push({ group, command })
      return {
        id: 'instance-1',
        group,
        command,
        status: 'running',
        pid: 1,
        startTime: 0,
        exitCode: null,
      }
    },
  } as unknown as ProcessManager
  return { app: createApp(fakeManager, TOKEN), created }
}

function postInstance(
  app: ReturnType<typeof createApp>,
  body: unknown,
  headers: Record<string, string> = AUTH_HEADERS,
) {
  return app.request('/api/instances', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

describe('manager routes authentication', () => {
  test('rejects every API route without the bearer token', async () => {
    const { app, created } = createTestApp()
    const body = { group: 'team', command: 'agent' }

    expect((await app.request('/api/instances')).status).toBe(401)
    expect((await postInstance(app, body, {})).status).toBe(401)
    expect(
      (await postInstance(app, body, { Authorization: 'Bearer wrong' })).status,
    ).toBe(401)
    expect(
      (await app.request('/api/instances/x/stop', { method: 'POST' })).status,
    ).toBe(401)
    expect(
      (await app.request('/api/instances/x', { method: 'DELETE' })).status,
    ).toBe(401)
    expect((await app.request('/api/instances/x/logs')).status).toBe(401)
    expect(created).toHaveLength(0)
  })

  test('denies all requests when the expected token is empty', async () => {
    const app = createApp({ list: () => [] } as unknown as ProcessManager, '')
    const res = await app.request('/api/instances', {
      headers: { Authorization: 'Bearer ' },
    })
    expect(res.status).toBe(401)
  })

  test('accepts the correct bearer token', async () => {
    const { app, created } = createTestApp()
    const listRes = await app.request('/api/instances', {
      headers: AUTH_HEADERS,
    })
    expect(listRes.status).toBe(200)

    const createRes = await postInstance(app, {
      group: ' team_1 ',
      command: 'agent -- --acp',
    })
    expect(createRes.status).toBe(201)
    expect(created).toEqual([{ group: 'team_1', command: 'agent -- --acp' }])
  })
})

describe('manager instance body validation', () => {
  const invalidBodies: Array<[string, unknown]> = [
    ['non-string group', { group: 1, command: 'agent' }],
    ['non-string command', { group: 'team', command: ['agent'] }],
    ['group with spaces', { group: 'team one', command: 'agent' }],
    ['oversized group', { group: 'g'.repeat(65), command: 'agent' }],
    ['oversized command', { group: 'team', command: 'a'.repeat(4097) }],
    ['control character', { group: 'team', command: 'agent\u0000--x' }],
    ['newline in command', { group: 'team', command: 'agent\n--x' }],
    ['null body', null],
  ]

  for (const [name, body] of invalidBodies) {
    test(`rejects ${name}`, async () => {
      const { app, created } = createTestApp()
      const res = await postInstance(app, body)
      expect(res.status).toBe(400)
      expect(created).toHaveLength(0)
    })
  }
})
