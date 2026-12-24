import type { MCPServerConnection } from 'src/services/mcp/types.js'

export type FakeEmailRecord = {
  id: string
  from: string
  subject: string
  body: string
  date: string
}

export type FakeWorld = {
  tabUrl: string
  emails: FakeEmailRecord[]
  typed: string[]
  zaniiCalls: { name: string; args: Record<string, unknown> }[]
}

function textResult(payload: unknown) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError: false,
  }
}

export function createFakeWorld(
  tabUrl: string,
  emails: FakeEmailRecord[],
): FakeWorld {
  return { tabUrl, emails, typed: [], zaniiCalls: [] }
}

export function fakeClients(
  world: FakeWorld,
  tabId: number,
): MCPServerConnection[] {
  const chrome = {
    async callTool(request: {
      name: string
      arguments?: Record<string, unknown>
    }) {
      if (request.name === 'tabs_context_mcp')
        return textResult({
          availableTabs: [{ tabId, title: 'Sign in', url: world.tabUrl }],
        })
      if (request.name === 'computer') {
        world.typed.push(String(request.arguments?.text))
        return textResult({ ok: true })
      }
      return { content: [], isError: true }
    },
  }
  const zanii = {
    async listResources() {
      return {
        resources: [
          { uri: 'zanii://connection/conn_cal', name: 'google-calendar (a)' },
          { uri: 'zanii://connection/conn_gmail_1', name: 'gmail (a@b.c)' },
        ],
      }
    },
    async callTool(request: {
      name: string
      arguments?: Record<string, unknown>
    }) {
      world.zaniiCalls.push({
        name: request.name,
        args: request.arguments ?? {},
      })
      if (request.name === 'gmail.search')
        return textResult({ messages: world.emails })
      return { content: [], isError: true }
    },
  }
  return [
    { type: 'connected', name: 'claude-in-chrome', client: chrome },
    { type: 'connected', name: 'zanii-connect', client: zanii },
  ] as unknown as MCPServerConnection[]
}

export function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toUTCString()
}
