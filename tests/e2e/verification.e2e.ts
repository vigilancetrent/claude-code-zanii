import { afterEach, expect, mock, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { getEmptyToolPermissionContext } from 'src/Tool.js'
import { logMock } from '../mocks/log'
import {
  FAKE_ZANII_KEY,
  type FakeEmail,
  startFakeZaniiConnect,
} from './harness.ts'

mock.module('src/utils/log.ts', logMock)

const { hasPermissionsToUseTool } = await import(
  'src/utils/permissions/permissions.js'
)
const { GetVerificationCodeTool } = await import(
  '@claude-code-best/builtin-tools/tools/GetVerificationCodeTool/GetVerificationCodeTool.js'
)

const TAB_ID = 314
const CODE = '650271'
const SECOND_CODE = '918304'
const GITHUB_LOGIN_URL = 'https://accounts.github.com/sessions/verified-device'

type Fixture = {
  typed: string[]
  zaniiArgs: string[]
  modelBodies: string[]
  close: () => Promise<void>
  context: Record<string, unknown>
}

let fixture: Fixture | null = null

afterEach(async () => {
  await fixture?.close()
  fixture = null
})

function recentDate(): string {
  return new Date(Date.now() - 60_000).toUTCString()
}

function githubEmail(body: string, from = 'GitHub <noreply@github.com>') {
  return {
    id: `m_${Math.random().toString(36).slice(2, 8)}`,
    from,
    subject: 'Your GitHub sign-in',
    body,
    date: recentDate(),
  }
}

async function startFakeChrome(tabUrl: string, typed: string[]) {
  const server = new Server(
    { name: 'fake-chrome', version: 'test' },
    { capabilities: { tools: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: ['tabs_context_mcp', 'computer'].map(name => ({
      name,
      inputSchema: { type: 'object' as const },
    })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async request => {
    if (request.params.name === 'tabs_context_mcp')
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              availableTabs: [{ tabId: TAB_ID, title: 'Sign in', url: tabUrl }],
            }),
          },
        ],
      }
    typed.push(String(request.params.arguments?.text))
    return { content: [{ type: 'text', text: 'typed' }] }
  })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'ccz-test', version: 'test' })
  await client.connect(clientSide)
  return { client, server }
}

async function setup(emails: FakeEmail[], tabUrl = GITHUB_LOGIN_URL) {
  const typed: string[] = []
  const zaniiArgs: string[] = []
  const zaniiServer = startFakeZaniiConnect({
    emails,
    onToolCall: (name, args) => zaniiArgs.push(JSON.stringify({ name, args })),
  })
  const zaniiClient = new Client({ name: 'ccz-test', version: 'test' })
  await zaniiClient.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${zaniiServer.port}/api/v1/mcp`),
      { requestInit: { headers: { 'X-API-Key': FAKE_ZANII_KEY } } },
    ),
  )
  const chrome = await startFakeChrome(tabUrl, typed)
  const clients = [
    { type: 'connected', name: 'claude-in-chrome', client: chrome.client },
    { type: 'connected', name: 'zanii-connect', client: zaniiClient },
  ]
  const appState = {
    toolPermissionContext: {
      ...getEmptyToolPermissionContext(),
      mode: 'bypassPermissions',
      isBypassPermissionsModeAvailable: true,
    },
    mcp: { clients },
  }
  const context = {
    abortController: new AbortController(),
    getAppState: () => appState,
    setAppState: () => {},
    options: { tools: [], mcpClients: clients },
    messages: [],
  }
  fixture = {
    typed,
    zaniiArgs,
    modelBodies: [],
    context,
    close: async () => {
      await chrome.client.close()
      await chrome.server.close()
      await zaniiClient.close()
      zaniiServer.stop(true)
    },
  }
  return fixture
}

async function decide(current: Fixture) {
  return hasPermissionsToUseTool(
    GetVerificationCodeTool,
    { tabId: TAB_ID },
    current.context as never,
    {} as never,
    'toolu_verify',
  )
}

async function runApproved(current: Fixture) {
  const result = await GetVerificationCodeTool.call(
    { tabId: TAB_ID },
    current.context as never,
  )
  const block = GetVerificationCodeTool.mapToolResultToToolResultBlockParam(
    result.data,
    'toolu_verify',
  )
  current.modelBodies.push(JSON.stringify(block))
  return block
}

test('matching email: asks, then types the code and keeps it from the model', async () => {
  const current = await setup([
    githubEmail(`Your GitHub verification code is ${CODE}.`),
  ])
  const decision = await decide(current)
  expect(decision.behavior).toBe('ask')
  expect((decision as { message?: string }).message).toBe(
    'Enter the verification code from github.com into github.com?',
  )
  current.modelBodies.push(JSON.stringify(decision))
  expect(current.typed).toEqual([])
  const block = await runApproved(current)
  expect(current.typed).toEqual([CODE])
  expect(block.content).toBe('Entered the verification code from github.com.')
  for (const body of current.modelBodies) expect(body).not.toContain(CODE)
  const search = current.zaniiArgs.find(entry => entry.includes('gmail.search'))
  expect(search).toContain('from:github.com after:')
  expect(search).toContain('conn_gmail_1')
})

test('code from a different domain is refused', async () => {
  const current = await setup([
    githubEmail(
      `Your GitHub verification code is ${CODE}.`,
      'GitHub <noreply@github.com.evil.io>',
    ),
  ])
  const decision = await decide(current)
  expect(decision.behavior).toBe('deny')
  expect((decision as { message?: string }).message).toBe(
    'No email from github.com arrived in the last 5 minutes.',
  )
  expect(JSON.stringify(decision)).not.toContain(CODE)
  expect(current.typed).toEqual([])
})

test('declining enters nothing', async () => {
  const current = await setup([
    githubEmail(`Your GitHub verification code is ${CODE}.`),
  ])
  const decision = await decide(current)
  expect(decision.behavior).toBe('ask')
  await Bun.sleep(200)
  expect(current.typed).toEqual([])
  expect(current.zaniiArgs.join('')).not.toContain(CODE)
})

test('two different codes fail safely', async () => {
  const current = await setup([
    githubEmail(`Your GitHub verification code is ${CODE}.`),
    githubEmail(`Your GitHub verification code is ${SECOND_CODE}.`),
  ])
  const decision = await decide(current)
  expect(decision.behavior).toBe('deny')
  expect((decision as { message?: string }).message).toBe(
    'More than one possible code was found in recent email from github.com, so nothing was entered.',
  )
  expect(JSON.stringify(decision)).not.toContain(CODE)
  expect(JSON.stringify(decision)).not.toContain(SECOND_CODE)
  expect(current.typed).toEqual([])
})
