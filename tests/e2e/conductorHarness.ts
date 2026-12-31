import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { conductorLineSchema } from '../../src/conductor/eventSchema.ts'
import type { ChatRequest } from './harness.ts'

const PROJECT_ROOT = resolve(import.meta.dir, '..', '..')
const CLI_PATH = join(PROJECT_ROOT, 'dist', 'cli-node.js')
const REMOVED_ENV_PREFIXES = [
  'NODE_ENV',
  'BUN_',
  'CLAUDE',
  'ANTHROPIC',
  'OPENAI',
  'GEMINI',
  'GROK',
  'FEATURE_',
  'ZANII',
  'CCZ_',
]

const REMOVE_ATTEMPTS = 20
const REMOVE_WAIT_MS = 100

export const MODEL = 'fake-model'

export type Usage = {
  prompt_tokens: number
  completion_tokens: number
  prompt_tokens_details?: { cached_tokens?: number }
}

export type Reply = {
  text?: string
  tools?: { name: string; arguments: Record<string, unknown> }[]
  usage?: Usage | null
  model?: string
  finishReason?: string
  status?: number
  errorText?: string
  delayMs?: number
  hangs?: boolean
  cutsOff?: boolean
}

export type ServerRequest = ChatRequest & { max_tokens?: number }
export type ReplyTo = (request: ServerRequest, index: number) => Reply
export type ConductorEvent = Record<string, unknown> & {
  type: string
  seq: number
}

export type ConductorRun = {
  exitCode: number
  stdout: string
  stderr: string
  lines: Record<string, unknown>[]
  events: ConductorEvent[]
  copiedEvents: ConductorEvent[]
  requests: ServerRequest[]
  headers: Headers[]
  countedUsage: Usage[]
}

const DEFAULT_USAGE: Usage = { prompt_tokens: 100, completion_tokens: 10 }

function toolCallsOf(reply: Reply) {
  return reply.tools?.map((tool, index) => ({
    index,
    id: `call_${crypto.randomUUID().slice(0, 8)}`,
    type: 'function',
    function: { name: tool.name, arguments: JSON.stringify(tool.arguments) },
  }))
}

function finishReasonOf(reply: Reply): string {
  return reply.finishReason ?? (reply.tools ? 'tool_calls' : 'stop')
}

function wholeAnswer(reply: Reply, usage: Usage | null): Response {
  return Response.json({
    id: 'chatcmpl-fake',
    object: 'chat.completion',
    model: reply.model ?? MODEL,
    choices: [
      {
        index: 0,
        finish_reason: finishReasonOf(reply),
        message: {
          role: 'assistant',
          content: reply.text ?? '',
          tool_calls: toolCallsOf(reply),
        },
      },
    ],
    ...(usage && { usage }),
  })
}

function streamedAnswer(reply: Reply, usage: Usage | null): Response {
  const chunk = (fields: Record<string, unknown>) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-fake',
      object: 'chat.completion.chunk',
      model: reply.model ?? MODEL,
      ...fields,
    })}\n\n`
  const choice = (delta: object, finishReason: string | null = null) =>
    chunk({ choices: [{ index: 0, delta, finish_reason: finishReason }] })
  const parts = [choice({ role: 'assistant', content: reply.text ?? '' })]
  if (reply.tools) parts.push(choice({ tool_calls: toolCallsOf(reply) }))
  if (!reply.cutsOff) {
    parts.push(choice({}, finishReasonOf(reply)))
    if (usage) parts.push(chunk({ choices: [], usage }))
    parts.push('data: [DONE]\n\n')
  }
  return new Response(parts.join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

function startModelServer(replyTo: ReplyTo) {
  const requests: ServerRequest[] = []
  const headers: Headers[] = []
  const countedUsage: Usage[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith('/chat/completions')) {
        return Response.json({ data: [] })
      }
      const body = (await request.json()) as ServerRequest
      headers.push(request.headers)
      const index = requests.push(body) - 1
      const reply = replyTo(body, index)
      if (reply.hangs) await new Promise(() => {})
      if (reply.delayMs) await Bun.sleep(reply.delayMs)
      if (reply.status) {
        return Response.json(
          { error: { message: reply.errorText ?? 'failed' } },
          { status: reply.status },
        )
      }
      const usage = reply.usage === undefined ? DEFAULT_USAGE : reply.usage
      if (usage && !reply.cutsOff) countedUsage.push(usage)
      return body.stream
        ? streamedAnswer(reply, usage)
        : wholeAnswer(reply, usage)
    },
  })
  return { server, requests, headers, countedUsage }
}

function buildEnv(extra: Record<string, string>): Record<string, string> {
  const kept = Object.entries(process.env).filter(
    ([name, value]) =>
      value !== undefined &&
      !REMOVED_ENV_PREFIXES.some(prefix =>
        name.toUpperCase().startsWith(prefix),
      ),
  ) as [string, string][]
  return { ...Object.fromEntries(kept), ...extra }
}

function parseLines(text: string): Record<string, unknown>[] {
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
}

async function removeFolder(folder: string): Promise<void> {
  for (let attempt = 0; attempt < REMOVE_ATTEMPTS; attempt += 1) {
    try {
      rmSync(folder, { recursive: true, force: true })
      return
    } catch {
      await Bun.sleep(REMOVE_WAIT_MS)
    }
  }
}

export async function runCli(options: {
  replyTo: ReplyTo
  prompt?: string
  args?: string[]
  env?: Record<string, string>
  settings?: Record<string, unknown>
  job?: Record<string, unknown> | null
}): Promise<ConductorRun> {
  const root = mkdtempSync(join(tmpdir(), 'ccz-conductor-e2e-'))
  const folderOf = (name: string) => {
    const folder = join(root, name)
    mkdirSync(folder)
    return folder
  }
  const configFolder = folderOf('config')
  const homeFolder = folderOf('home')
  const projectFolder = folderOf('project')
  const eventsPath = join(root, 'state', 'events.jsonl')
  const jobPath = join(root, 'job.json')
  writeFileSync(
    join(configFolder, 'settings.json'),
    JSON.stringify(options.settings ?? {}),
  )
  if (options.job !== null) {
    const job = {
      version: 2,
      job_id: 'job-1',
      attempt: 3,
      events_path: eventsPath,
      ...options.job,
    }
    writeFileSync(jobPath, JSON.stringify(job))
  }
  const model = startModelServer(options.replyTo)
  const child = Bun.spawn(
    [
      'node',
      CLI_PATH,
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      ...(options.args ?? ['--dangerously-skip-permissions']),
      options.prompt ?? 'Do the job.',
    ],
    {
      cwd: projectFolder,
      env: buildEnv({
        HOME: homeFolder,
        USERPROFILE: homeFolder,
        CLAUDE_CONFIG_DIR: configFolder,
        CLAUDE_CODE_USE_OPENAI: '1',
        OPENAI_BASE_URL: `http://127.0.0.1:${model.server.port}/v1`,
        OPENAI_API_KEY: 'test',
        OPENAI_MODEL: MODEL,
        DISABLE_AUTOUPDATER: '1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        ZANII_PROOF: '0',
        ...(options.job !== null && {
          CCZ_CONDUCTOR: '1',
          CCZ_CONDUCTOR_JOB: jobPath,
        }),
        ...options.env,
      }),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    const lines = parseLines(stdout)
    const events = lines
      .filter(line => line.type === 'conductor')
      .map(line => conductorLineSchema.parse(line).event as ConductorEvent)
    const copiedEvents =
      options.job === null
        ? []
        : (parseLines(readFileSync(eventsPath, 'utf8')) as ConductorEvent[])
    return {
      exitCode,
      stdout,
      stderr,
      lines,
      events,
      copiedEvents,
      requests: model.requests,
      headers: model.headers,
      countedUsage: model.countedUsage,
    }
  } finally {
    child.kill()
    await model.server.stop(true)
    await removeFolder(root)
  }
}
