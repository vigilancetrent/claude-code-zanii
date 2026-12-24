import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Terminal } from '@xterm/headless'
import { type IPty, spawn } from 'bun-pty'
import {
  DEFAULT_BUILD_FEATURES,
  getMacroDefines,
} from '../../scripts/defines.ts'

const PROJECT_ROOT = resolve(import.meta.dir, '..', '..')
const CLI_PATH = join(PROJECT_ROOT, 'src', 'entrypoints', 'cli.tsx')
const COLUMNS = 120
const ROWS = 40
const POLL_INTERVAL_MS = 50
const DEFAULT_WAIT_MS = 30_000
const STARTUP_SETTLE_MS = 2500
const NON_BREAKING_SPACE = /\u00a0/g
const STRIPPED_ENV_PREFIXES = [
  'NODE_ENV',
  'BUN_',
  'CLAUDE',
  'ANTHROPIC',
  'OPENAI',
  'GEMINI',
  'GROK',
  'FEATURE_',
  'ZANII',
]

export type ToolCallReply = { name: string; arguments: Record<string, unknown> }

export type FakeReply = {
  text?: string
  toolCall?: ToolCallReply
  chunkDelayMs?: number
  chunks?: number
}

export type ReplyContext = {
  body: ChatRequest
  index: number
  headers: Headers
}

export type ReplyHandler = (context: ReplyContext) => FakeReply

export type ChatMessage = {
  role: string
  content: unknown
  tool_calls?: unknown
}

export type ChatRequest = {
  model?: string
  stream?: boolean
  messages: ChatMessage[]
  tools?: unknown[]
}

export type StartOptions = {
  reply?: ReplyHandler
  args?: string[]
  env?: Record<string, string>
  settings?: Record<string, unknown>
  fakeZaniiConnect?: boolean
}

export const FAKE_ZANII_KEY = 'test-key'
export const FAKE_APPROVAL_URL = 'https://vault.example.test/approve/apr_123'
export const FAKE_GMAIL_EMAIL = 'owner@example.test'
export const FAKE_EMAIL_SUBJECT = 'Quarterly numbers ready'

const FAKE_CONNECTION_ID = 'conn_gmail_1'

export type FakeEmail = {
  id: string
  from: string
  subject: string
  body: string
  date: string
}

function base64Url(text: string): string {
  return Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function vaultGmailMessage(messageId: string, email: FakeEmail) {
  return {
    id: messageId,
    threadId: `thread-${messageId}`,
    labelIds: ['INBOX'],
    snippet: email.body.slice(0, 80),
    internalDate: String(Date.parse(email.date)),
    payload: {
      mimeType: 'multipart/alternative',
      headers: [
        { name: 'From', value: email.from },
        { name: 'Subject', value: email.subject },
        { name: 'Date', value: email.date },
      ],
      body: { size: 0 },
      parts: [
        { mimeType: 'text/plain', body: { data: base64Url(email.body) } },
        {
          mimeType: 'text/html',
          body: { data: base64Url(`<p>${email.body}</p>`) },
        },
      ],
    },
  }
}

export type FakeZaniiOptions = {
  emails?: FakeEmail[]
  onToolCall?: (name: string, args: Record<string, unknown>) => void
}

const FAKE_ZANII_TOOLS = [
  'gmail.listEmails',
  'gmail.search',
  'gmail.getMessage',
  'gmail.sendEmail',
  'calendar.listEvents',
  'sheets.readRange',
].map(name => ({
  name,
  description: `Fake ${name}`,
  inputSchema: {
    type: 'object',
    properties: { connection_id: { type: 'string' } },
    required: ['connection_id'],
  },
}))

function jsonRpcResult(id: unknown, result: unknown): Response {
  return Response.json({ jsonrpc: '2.0', id, result })
}

function textToolResult(id: unknown, payload: unknown): Response {
  return jsonRpcResult(id, {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    isError: false,
  })
}

function handleZaniiRpc(
  message: {
    id?: unknown
    method?: string
    params?: Record<string, unknown>
  },
  options: FakeZaniiOptions,
): Response {
  const { id, method, params } = message
  if (id === undefined) return new Response(null, { status: 202 })
  switch (method) {
    case 'initialize':
      return jsonRpcResult(id, {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'Zanii Connect', version: 'test' },
      })
    case 'tools/list':
      return jsonRpcResult(id, { tools: FAKE_ZANII_TOOLS })
    case 'tools/call':
      options.onToolCall?.(
        String(params?.name),
        (params?.arguments ?? {}) as Record<string, unknown>,
      )
      if (params?.name === 'gmail.search')
        return textToolResult(id, {
          result: {
            messages: (options.emails ?? []).map(email => ({
              id: email.id,
              threadId: `thread-${email.id}`,
            })),
            resultSizeEstimate: options.emails?.length ?? 0,
          },
          execution_id: 'exec-search',
        })
      if (params?.name === 'gmail.getMessage') {
        const args = (params?.arguments ?? {}) as Record<string, unknown>
        const email = options.emails?.find(
          entry => entry.id === args.message_id,
        )
        if (!email)
          return textToolResult(id, {
            error: 'Requested entity was not found.',
          })
        return textToolResult(id, {
          result: vaultGmailMessage(String(args.message_id), email),
          execution_id: 'exec-get',
        })
      }
      if (params?.name === 'gmail.listEmails')
        return textToolResult(id, {
          emails: [{ id: 'm1', subject: FAKE_EMAIL_SUBJECT }],
        })
      if (params?.name === 'gmail.sendEmail')
        return textToolResult(id, {
          status: 'pending_approval',
          approval_id: 'apr_123',
          approval_url: FAKE_APPROVAL_URL,
          message: 'Share the approval_url with the user so they can confirm.',
        })
      return jsonRpcResult(id, {
        content: [{ type: 'text', text: 'unknown tool' }],
        isError: true,
      })
    case 'resources/list':
      return jsonRpcResult(id, {
        resources: [
          {
            uri: `zanii://connection/${FAKE_CONNECTION_ID}`,
            name: `gmail (${FAKE_GMAIL_EMAIL})`,
            mimeType: 'application/json',
          },
        ],
      })
    case 'resources/read':
      return jsonRpcResult(id, {
        contents: [
          {
            uri: params?.uri,
            mimeType: 'application/json',
            text: JSON.stringify({
              connection_id: FAKE_CONNECTION_ID,
              provider: 'gmail',
              status: 'connected',
              account_email: FAKE_GMAIL_EMAIL,
            }),
          },
        ],
      })
    default:
      return Response.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: 'Method not found' },
      })
  }
}

export function startFakeZaniiConnect(options: FakeZaniiOptions = {}) {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async request => {
      if (request.method !== 'POST')
        return new Response('method not allowed', { status: 405 })
      if (request.headers.get('x-api-key') !== FAKE_ZANII_KEY)
        return Response.json({ detail: 'invalid api key' }, { status: 401 })
      return handleZaniiRpc(await request.json(), options)
    },
  })
}

const KEY_SEQUENCES: Record<string, string> = {
  enter: '\r',
  escape: '\x1b',
  up: '\x1b[A',
  down: '\x1b[B',
  left: '\x1b[D',
  right: '\x1b[C',
  'shift+up': '\x1b[1;2A',
  'shift+down': '\x1b[1;2B',
  'shift+enter': '\x1b[13;2u',
  'ctrl+c': '\x03',
  'ctrl+j': '\n',
  'ctrl+x': '\x18',
  'ctrl+k': '\x0b',
  tab: '\t',
  backspace: '\x7f',
}

export type KeyName = keyof typeof KEY_SEQUENCES

export function messageText(message: ChatMessage): string {
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return ''
  return message.content
    .map(part =>
      part && typeof part === 'object' && 'text' in part
        ? String(part.text)
        : '',
    )
    .join('')
}

export function lastUserText(body: ChatRequest): string {
  const users = body.messages.filter(message => message.role === 'user')
  const last = users[users.length - 1]
  return last ? messageText(last) : ''
}

function defaultReply({ index }: ReplyContext): FakeReply {
  return { text: `fake reply number ${index + 1}` }
}

function sseLine(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

function splitIntoChunks(text: string, count: number): string[] {
  const size = Math.max(1, Math.ceil(text.length / count))
  const parts: string[] = []
  for (let offset = 0; offset < text.length; offset += size)
    parts.push(text.slice(offset, offset + size))
  return parts
}

function chunkEnvelope(
  delta: Record<string, unknown>,
  finishReason: string | null = null,
) {
  return {
    id: 'chatcmpl-fake',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: 'fake-model',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  }
}

function streamReply(
  reply: FakeReply,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const delay = reply.chunkDelayMs ?? 0
  return new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        if (!signal.aborted)
          controller.enqueue(encoder.encode(sseLine(payload)))
      }
      const pause = () => (delay > 0 ? Bun.sleep(delay) : Promise.resolve())
      try {
        send(chunkEnvelope({ role: 'assistant', content: '' }))
        for (const part of splitIntoChunks(
          reply.text ?? '',
          reply.chunks ?? 4,
        )) {
          if (signal.aborted) return
          await pause()
          send(chunkEnvelope({ content: part }))
        }
        if (reply.toolCall) {
          send(
            chunkEnvelope({
              tool_calls: [
                {
                  index: 0,
                  id: `call_${Math.random().toString(36).slice(2, 10)}`,
                  type: 'function',
                  function: {
                    name: reply.toolCall.name,
                    arguments: JSON.stringify(reply.toolCall.arguments),
                  },
                },
              ],
            }),
          )
        }
        send(chunkEnvelope({}, reply.toolCall ? 'tool_calls' : 'stop'))
        send({
          ...chunkEnvelope({}),
          choices: [],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        })
        if (!signal.aborted)
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      } catch {
        return
      }
    },
  })
}

function buildChildEnv(
  baseUrl: string,
  configDir: string,
  homeDir: string,
  extra: Record<string, string>,
) {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (
      STRIPPED_ENV_PREFIXES.some(prefix => key.toUpperCase().startsWith(prefix))
    )
      continue
    env[key] = value
  }
  return {
    ...env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_USE_OPENAI: '1',
    OPENAI_BASE_URL: baseUrl,
    OPENAI_API_KEY: 'test',
    OPENAI_MODEL: 'fake-model',
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    ZANII_PROOF: '0',
    FORCE_COLOR: '0',
    TERM: 'xterm-256color',
    ...extra,
  }
}

function seedConfig(
  configDir: string,
  projectDir: string,
  settings: Record<string, unknown>,
) {
  const trusted = {
    hasTrustDialogAccepted: true,
    hasCompletedProjectOnboarding: true,
    projectOnboardingSeenCount: 1,
  }
  const projectKeys = new Set([projectDir, projectDir.replace(/\\/g, '/')])
  const config = {
    hasCompletedOnboarding: true,
    lastOnboardingVersion: '99.0.0',
    theme: 'dark',
    autoUpdates: false,
    numStartups: 5,
    bypassPermissionsModeAccepted: true,
    hasSeenTasksHint: true,
    projects: Object.fromEntries([...projectKeys].map(key => [key, trusted])),
  }
  writeFileSync(
    join(configDir, '.zaniicode.json'),
    JSON.stringify(config, null, 2),
  )
  writeFileSync(
    join(configDir, 'settings.json'),
    JSON.stringify(
      { permissions: { defaultMode: 'default' }, ...settings },
      null,
      2,
    ),
  )
}

function bunArgs(extraArgs: string[]): string[] {
  const defines = {
    ...getMacroDefines(),
    'process.env.NODE_ENV': JSON.stringify('production'),
  }
  const defineArgs = Object.entries(defines).flatMap(([key, value]) => [
    '-d',
    `${key}:${value}`,
  ])
  const featureArgs = DEFAULT_BUILD_FEATURES.flatMap(name => [
    '--feature',
    name,
  ])
  return ['run', ...defineArgs, ...featureArgs, CLI_PATH, ...extraArgs]
}

function killTree(pid: number) {
  if (process.platform === 'win32') {
    Bun.spawnSync(['taskkill', '/PID', String(pid), '/T', '/F'], {
      stdout: 'ignore',
      stderr: 'ignore',
    })
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      return
    }
  }
}

export class CliSession {
  private readonly terminal = new Terminal({
    cols: COLUMNS,
    rows: ROWS,
    allowProposedApi: true,
    scrollback: 2000,
  })
  private readonly received: ChatRequest[] = []
  private server: ReturnType<typeof Bun.serve> | null = null
  private zaniiServer: ReturnType<typeof Bun.serve> | null = null
  private pty: IPty | null = null
  private tempRoot = ''
  private exitCode: number | null = null
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(private readonly options: StartOptions = {}) {}

  async start(): Promise<this> {
    this.tempRoot = mkdtempSync(join(tmpdir(), 'ccz-e2e-'))
    const configDir = join(this.tempRoot, 'config')
    const homeDir = join(this.tempRoot, 'home')
    const projectDir = join(this.tempRoot, 'project')
    for (const dir of [configDir, homeDir, projectDir])
      mkdirSync(dir, { recursive: true })
    seedConfig(configDir, projectDir, this.options.settings ?? {})
    this.server = this.startServer()
    const baseUrl = `http://127.0.0.1:${this.server.port}/v1`
    const extraEnv = { ...this.options.env }
    if (this.options.fakeZaniiConnect) {
      this.zaniiServer = startFakeZaniiConnect()
      extraEnv.ZANII_CONNECT_API_KEY = FAKE_ZANII_KEY
      extraEnv.ZANII_CONNECT_URL = `http://127.0.0.1:${this.zaniiServer.port}/api/v1/mcp`
    }
    this.pty = spawn(process.execPath, bunArgs(this.options.args ?? []), {
      name: 'xterm-256color',
      cols: COLUMNS,
      rows: ROWS,
      cwd: projectDir,
      env: buildChildEnv(baseUrl, configDir, homeDir, extraEnv),
    })
    this.pty.onData(data => {
      this.pendingWrite = this.pendingWrite.then(
        () => new Promise(done => this.terminal.write(data, done)),
      )
    })
    this.pty.onExit(({ exitCode }) => {
      this.exitCode = exitCode
    })
    return this
  }

  private startServer() {
    const handler = this.options.reply ?? defaultReply
    return Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      idleTimeout: 0,
      fetch: async request => {
        const url = new URL(request.url)
        if (request.method === 'GET' && url.pathname.endsWith('/models')) {
          return Response.json({
            object: 'list',
            data: [{ id: 'fake-model', object: 'model' }],
          })
        }
        if (
          request.method !== 'POST' ||
          !url.pathname.endsWith('/chat/completions')
        ) {
          return new Response('not found', { status: 404 })
        }
        const body = (await request.json()) as ChatRequest
        const index = this.received.length
        this.received.push(body)
        const reply = handler({ body, index, headers: request.headers })
        if (body.stream === false) {
          return Response.json({
            id: 'chatcmpl-fake',
            object: 'chat.completion',
            model: 'fake-model',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: reply.text ?? '' },
                finish_reason: 'stop',
              },
            ],
            usage: {
              prompt_tokens: 10,
              completion_tokens: 5,
              total_tokens: 15,
            },
          })
        }
        return new Response(streamReply(reply, request.signal), {
          headers: {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache',
          },
        })
      },
    })
  }

  type(text: string) {
    this.pty?.write(text)
  }

  async typeSlowly(text: string, gapMs = 15) {
    for (const character of text) {
      this.pty?.write(character)
      await Bun.sleep(gapMs)
    }
  }

  press(key: KeyName) {
    this.pty?.write(KEY_SEQUENCES[key] as string)
  }

  paste(text: string) {
    this.pty?.write(`\x1b[200~${text}\x1b[201~`)
  }

  async screenText(): Promise<string> {
    await this.pendingWrite
    const buffer = this.terminal.buffer.active
    const lines: string[] = []
    for (let row = 0; row < buffer.length; row++) {
      lines.push(buffer.getLine(row)?.translateToString(true) ?? '')
    }
    return lines.join('\n').replace(NON_BREAKING_SPACE, ' ')
  }

  async waitForText(
    expected: string | RegExp,
    timeoutMs = DEFAULT_WAIT_MS,
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const screen = await this.screenText()
      if (
        typeof expected === 'string'
          ? screen.includes(expected)
          : expected.test(screen)
      )
        return screen
      await Bun.sleep(POLL_INTERVAL_MS)
    }
    const screen = await this.screenText()
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for ${String(expected)}. Screen:\n${screen.trimEnd()}`,
    )
  }

  async waitFor(
    condition: () => boolean,
    description: string,
    timeoutMs = DEFAULT_WAIT_MS,
  ) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (condition()) return
      await Bun.sleep(POLL_INTERVAL_MS)
    }
    throw new Error(
      `Timed out after ${timeoutMs}ms waiting for ${description}. Screen:\n${await this.screenText()}`,
    )
  }

  async waitForReady(timeoutMs = 90_000) {
    await this.waitForText('❯ Try "', timeoutMs)
    await this.waitFor(
      () => this.received.length > 0,
      'the startup warm-up request',
      timeoutMs,
    )
    await Bun.sleep(STARTUP_SETTLE_MS)
  }

  requests(): ChatRequest[] {
    return [...this.received]
  }

  requestsWithUserText(text: string): ChatRequest[] {
    return this.received.filter(
      body => body.tools !== undefined && lastUserText(body).includes(text),
    )
  }

  exited(): number | null {
    return this.exitCode
  }

  async stop() {
    const pid = this.pty?.pid
    if (pid && this.exitCode === null) killTree(pid)
    try {
      this.pty?.kill()
    } catch {}
    this.pty = null
    this.server?.stop(true)
    this.server = null
    this.zaniiServer?.stop(true)
    this.zaniiServer = null
    this.terminal.dispose()
    if (this.tempRoot) {
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          rmSync(this.tempRoot, { recursive: true, force: true })
          break
        } catch {
          await Bun.sleep(300)
        }
      }
    }
  }
}

export async function start(options: StartOptions = {}): Promise<CliSession> {
  return new CliSession(options).start()
}
