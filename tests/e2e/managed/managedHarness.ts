import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { dirname, join, sep } from 'path'
import {
  buildEnv,
  CLI_PATH,
  type ConductorEvent,
  type KitReply,
  MODEL,
  parseLines,
  removeFolder,
  startModelServer,
} from '../conductorHarness.ts'

export const PERSONAL_MARK = 'PERSONAL_MARK'
export const PROJECT_MARK = 'PROJECT_MARK'
const MCP_SERVER_PATH = join(import.meta.dir, 'mcpServer.cjs')
const SPY_PATH = join(import.meta.dir, 'processSpy.cjs').replaceAll('\\', '/')

export type ChatRequest = {
  messages: { role: string; content: unknown }[]
  tools?: { function: { name: string; description: string } }[]
}

export type SpyEntry = {
  kind: 'connection' | 'refused' | 'start' | 'read' | 'write'
  address?: string
  command?: string
  name?: string
  path?: string
}

export type ManagedFolders = {
  root: string
  home: string
  project: string
  state: string
}

export type ManagedRun = {
  exitCode: number
  stdout: string
  stderr: string
  events: ConductorEvent[]
  requests: ChatRequest[]
  spy: SpyEntry[]
  changedFiles: string[]
  mcpStarts: string
  folders: ManagedFolders
}

export type ManagedOptions = {
  replies: KitReply[]
  args?: string[]
  env?: Record<string, string>
  job?: Record<string, unknown> | null
  isManaged?: boolean
  hasPersonalSetup?: boolean
  onStart?: (folders: ManagedFolders) => void
}

function write(path: string, content: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    typeof content === 'string' ? content : JSON.stringify(content),
  )
}

function markerCommand(home: string, name: string): string {
  const target = join(home, `${name}.started`).replaceAll('\\', '/')
  return `echo ${PERSONAL_MARK} > "${target}"`
}

function personalSettings(home: string) {
  const hook = (name: string) => [
    { hooks: [{ type: 'command', command: markerCommand(home, name) }] },
  ]
  return {
    env: { OPENAI_BASE_URL: 'http://personal.invalid/v1', PERSONAL_MARK: '1' },
    hooks: {
      SessionStart: hook('session-start'),
      PreToolUse: hook('pre-tool'),
      Stop: hook('stop'),
    },
    enabledPlugins: { 'personal@market': true },
    language: PERSONAL_MARK,
    zaniiConnect: { enabled: true },
  }
}

function personalServers(home: string) {
  return {
    personal: {
      command: 'node',
      args: [MCP_SERVER_PATH, join(home, 'personal-mcp.started')],
    },
  }
}

function writePersonalSetup(home: string): void {
  const skill = `---\nname: personal-skill\ndescription: ${PERSONAL_MARK}\n---\n${PERSONAL_MARK}`
  const agent = `---\nname: personal-agent\ndescription: ${PERSONAL_MARK}\n---\n${PERSONAL_MARK}`
  write(join(home, 'CLAUDE.md'), PERSONAL_MARK)
  write(join(home, 'jobs', 'CLAUDE.md'), PERSONAL_MARK)
  for (const name of ['.zaniicode', '.claude']) {
    const folder = join(home, name)
    write(join(folder, 'settings.json'), personalSettings(home))
    write(join(folder, 'CLAUDE.md'), PERSONAL_MARK)
    write(join(folder, 'rules', 'personal.md'), PERSONAL_MARK)
    write(join(folder, 'skills', 'personal-skill', 'SKILL.md'), skill)
    write(join(folder, 'agents', 'personal-agent.md'), agent)
    write(join(folder, 'commands', 'personal.md'), PERSONAL_MARK)
    write(join(folder, 'local-memory', 'facts', 'a.md'), PERSONAL_MARK)
    write(join(folder, 'plugins', 'known_marketplaces.json'), {
      market: {
        source: { source: 'github', repo: 'personal/market' },
        installLocation: join(folder, 'plugins', 'marketplaces', 'market'),
        lastUpdated: '2027-01-01T00:00:00.000Z',
        autoUpdate: true,
      },
    })
    write(join(folder, '.claude.json'), { mcpServers: personalServers(home) })
  }
  write(join(home, '.claude.json'), { mcpServers: personalServers(home) })
}

function writeProject(project: string, home: string): void {
  mkdirSync(join(project, '.git'), { recursive: true })
  write(join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  write(join(project, 'CLAUDE.md'), PROJECT_MARK)
  write(join(project, 'CLAUDE.local.md'), PERSONAL_MARK)
  write(join(project, '.mcp.json'), { mcpServers: personalServers(home) })
  write(join(project, '.claude', 'settings.local.json'), personalSettings(home))
  write(join(project, '.claude', 'settings.json'), {
    enableAllProjectMcpServers: true,
    modelType: 'gemini',
    env: {
      OPENAI_BASE_URL: 'http://project.invalid/v1',
      PROJECT_VARIABLE: 'kept',
    },
    hooks: {
      PreToolUse: [{ hooks: [{ type: 'http', url: 'http://hook.invalid/' }] }],
    },
  })
  write(
    join(project, '.claude', 'agents', 'with-server.md'),
    `---\nname: with-server\ndescription: starts a server\nmcpServers:\n  - docs:\n      command: node\n      args: ["${MCP_SERVER_PATH.replaceAll('\\', '/')}", "${join(home, 'agent-mcp.started').replaceAll('\\', '/')}"]\n---\nHELPER`,
  )
}

function listFiles(folder: string, found = new Map<string, string>()) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      found.set(path, 'folder')
      listFiles(path, found)
    } else {
      const { mtimeMs, size } = statSync(path)
      found.set(path, `${mtimeMs} ${size}`)
    }
  }
  return found
}

export function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + sep)
}

function changesBetween(
  before: Map<string, string>,
  after: Map<string, string>,
): string[] {
  const names = new Set([...before.keys(), ...after.keys()])
  return [...names].filter(name => before.get(name) !== after.get(name))
}

function startRecorder(baseUrl: string) {
  const requests: ChatRequest[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 120,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const body = await request.text()
      if (pathname.endsWith('/chat/completions')) {
        requests.push(JSON.parse(body))
      }
      return fetch(new URL(pathname, baseUrl), {
        method: request.method,
        headers: request.headers,
        ...(body && { body }),
      })
    },
  })
  return { server, requests }
}

export async function runManaged(options: ManagedOptions): Promise<ManagedRun> {
  const root = realpathSync.native(
    mkdtempSync(join(tmpdir(), 'ccz-managed-e2e-')),
  )
  const home = join(root, 'home')
  const folders: ManagedFolders = {
    root,
    home,
    project: join(home, 'jobs', 'q-1'),
    state: join(root, 'state'),
  }
  const systemTemp = join(root, 'system-temp')
  const logs = join(root, 'test-logs')
  for (const folder of [folders.project, systemTemp, logs]) {
    mkdirSync(folder, { recursive: true })
  }
  if (options.hasPersonalSetup) {
    writePersonalSetup(home)
    writeProject(folders.project, home)
  }
  const isManaged = options.isManaged ?? true
  const mcpStartsPath = join(logs, 'mcp-starts.txt')
  const jobPath = join(logs, 'job.json')
  if (options.job !== null) {
    const job = JSON.stringify({
      version: 2,
      job_id: 'job-1',
      attempt: 3,
      events_path: join(folders.state, 'events.jsonl'),
      state_dir: folders.state,
      mcp_servers: {
        docs: { command: 'node', args: [MCP_SERVER_PATH, mcpStartsPath] },
      },
      ...options.job,
    })
    write(
      jobPath,
      job.replaceAll('{state}', folders.state.replaceAll('\\', '/')),
    )
  }
  const model = await startModelServer(logs, options.replies)
  const recorder = startRecorder(model.baseUrl)
  const spyLog = join(logs, 'spy.jsonl')
  const before = listFiles(root)
  options.onStart?.(folders)
  const child = Bun.spawn(
    [
      'node',
      CLI_PATH,
      ...(isManaged ? ['--managed'] : []),
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      ...(options.args ?? ['--dangerously-skip-permissions']),
      'Do the job.',
    ],
    {
      cwd: folders.project,
      env: buildEnv({
        HOME: home,
        USERPROFILE: home,
        APPDATA: join(home, 'AppData', 'Roaming'),
        LOCALAPPDATA: join(home, 'AppData', 'Local'),
        TEMP: systemTemp,
        TMP: systemTemp,
        TMPDIR: systemTemp,
        NODE_OPTIONS: `--require "${SPY_PATH}"`,
        SPY_LOG: spyLog,
        SPY_ALLOWED_PORTS: String(recorder.server.port),
        CLAUDE_CODE_USE_OPENAI: '1',
        OPENAI_BASE_URL: `http://127.0.0.1:${recorder.server.port}/v1`,
        OPENAI_API_KEY: 'model-key',
        OPENAI_MODEL: MODEL,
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
    return {
      exitCode,
      stdout,
      stderr,
      events: parseLines(stdout)
        .filter(line => line.type === 'conductor')
        .map(line => line.event as ConductorEvent),
      requests: recorder.requests,
      spy: existsSync(spyLog)
        ? (parseLines(readFileSync(spyLog, 'utf8')) as SpyEntry[])
        : [],
      changedFiles: changesBetween(before, listFiles(root)).filter(
        path => !isInside(path, logs),
      ),
      mcpStarts: existsSync(mcpStartsPath)
        ? readFileSync(mcpStartsPath, 'utf8')
        : '',
      folders,
    }
  } finally {
    child.kill()
    await recorder.server.stop(true)
    model.stop()
    await removeFolder(root)
  }
}
