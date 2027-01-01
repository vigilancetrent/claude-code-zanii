import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { conductorLineSchema } from '../../src/conductor/eventSchema.ts'

const PROJECT_ROOT = resolve(import.meta.dir, '..', '..')
export const CLI_PATH = join(PROJECT_ROOT, 'dist', 'cli-node.js')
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

const FAKE_SERVER_PATH = join(
  PROJECT_ROOT,
  'packages',
  'conductor-test-kit',
  'bin',
  'fake-model-server.mjs',
)

export const MODEL = 'kit-model'

type KitUsage = {
  prompt_tokens?: number
  completion_tokens?: number
  cached_tokens?: number
}

export type KitReply = {
  when?: {
    has_tools?: boolean
    last_role?: string
    last_user_contains?: string
  }
  repeat?: boolean
  status?: number
  text?: string
  tool_calls?: { name: string; arguments: Record<string, unknown> }[]
  finish_reason?: string
  answer_model?: string
  usage?: KitUsage | null
  first_byte_delay_ms?: number
  cut_off?: boolean
  broken_json?: boolean
}

type KitTokens = {
  input: number
  output: number
  cache_read: number
  total: number
}

export type ServerReport = {
  requests: number
  tokens: KitTokens
  tokens_reported_to_client: KitTokens
  log: {
    matched: boolean
    outcome: string
    stream: boolean
    tokens: KitTokens
  }[]
}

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
  final: ConductorEvent
  requests: ConductorEvent[]
  report: ServerReport
  handover: Record<string, unknown> | null
}

async function readFirstLine(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (!text.includes('\n')) {
    const { done, value } = await reader.read()
    if (done) throw new Error('the fake model server did not start')
    text += decoder.decode(value, { stream: true })
  }
  reader.releaseLock()
  return text.slice(0, text.indexOf('\n'))
}

export async function startModelServer(root: string, replies: KitReply[]) {
  const scenarioPath = join(root, 'scenario.json')
  writeFileSync(scenarioPath, JSON.stringify({ name: 'e2e', replies }))
  const server = Bun.spawn(
    ['node', FAKE_SERVER_PATH, '--scenario', scenarioPath],
    { stdout: 'pipe', stderr: 'inherit' },
  )
  const address = JSON.parse(await readFirstLine(server.stdout))
  return {
    baseUrl: address.base_url as string,
    stop: () => server.kill(),
    async readReport(): Promise<ServerReport> {
      return (await fetch(address.report_url)).json() as Promise<ServerReport>
    },
  }
}

export function buildEnv(
  extra: Record<string, string>,
): Record<string, string> {
  const kept = Object.entries(process.env).filter(
    ([name, value]) =>
      value !== undefined &&
      !REMOVED_ENV_PREFIXES.some(prefix =>
        name.toUpperCase().startsWith(prefix),
      ),
  ) as [string, string][]
  return { ...Object.fromEntries(kept), ...extra }
}

export function parseLines(text: string): Record<string, unknown>[] {
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
}

export async function removeFolder(folder: string): Promise<void> {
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
  replies: KitReply[]
  prompt?: string
  args?: string[]
  env?: Record<string, string>
  settings?: Record<string, unknown>
  job?: Record<string, unknown> | null
  projectFiles?: Record<string, string>
  handoverIn?: string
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
  const handoverInPath = join(root, 'handover-in.json')
  const handoverOutPath = join(root, 'state', 'handover.json')
  for (const [name, text] of Object.entries(options.projectFiles ?? {})) {
    writeFileSync(join(projectFolder, name), text)
  }
  if (options.handoverIn !== undefined) {
    writeFileSync(handoverInPath, options.handoverIn)
  }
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
      handover_out: handoverOutPath,
      ...(options.handoverIn !== undefined && { handover_in: handoverInPath }),
      ...options.job,
    }
    writeFileSync(jobPath, JSON.stringify(job))
  }
  const model = await startModelServer(root, options.replies)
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
        OPENAI_BASE_URL: model.baseUrl,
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
    const copiedEvents = !existsSync(eventsPath)
      ? []
      : (parseLines(readFileSync(eventsPath, 'utf8')) as ConductorEvent[])
    return {
      exitCode,
      stdout,
      stderr,
      lines,
      events,
      copiedEvents,
      final: events.at(-1)!,
      requests: events.filter(event => event.type === 'request'),
      report: await model.readReport(),
      handover: existsSync(handoverOutPath)
        ? JSON.parse(readFileSync(handoverOutPath, 'utf8'))
        : null,
    }
  } finally {
    child.kill()
    model.stop()
    await removeFolder(root)
  }
}

function listFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true }).map(String).sort()
}

export async function runCapabilities(
  flags: string[],
  env: Record<string, string>,
  settings: Record<string, unknown> = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'ccz-capabilities-e2e-'))
  const settingsPath = join(root, 'settings.json')
  writeFileSync(settingsPath, JSON.stringify(settings))
  const child = Bun.spawn(['node', CLI_PATH, 'capabilities', ...flags], {
    cwd: root,
    env: buildEnv({
      HOME: root,
      USERPROFILE: root,
      CLAUDE_CONFIG_DIR: root,
      CLAUDE_CODE_USE_OPENAI: '1',
      OPENAI_API_KEY: 'test',
      ...env,
    }),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { stdout, stderr, exitCode, files: listFiles(root) }
  } finally {
    child.kill()
    await removeFolder(root)
  }
}
