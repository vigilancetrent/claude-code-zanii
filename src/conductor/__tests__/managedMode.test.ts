import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'path'
import type { ScopedMcpServerConfig } from '../../services/mcp/types.js'
import { subprocessEnv } from '../../utils/subprocessEnv.js'
import { mayStartMcpServer, prepareJobMcpServers } from '../jobMcpServers.js'
import { type ConductorJob, parseConductorJob } from '../jobFile.js'
import {
  findConflictingFlag,
  isManagedStart,
  managedArguments,
  managedEnvironment,
} from '../managedMode.js'
import { projectSettingsForRun } from '../managedSettings.js'
import { setManagedJob } from '../managedState.js'

const DOCS_SERVER = { command: 'node', args: ['docs.js'] }
const PROJECT_SETTINGS = {
  modelType: 'gemini' as const,
  apiKeyHelper: 'helper',
  enabledPlugins: { 'a@b': true },
  language: 'english',
  env: {
    OPENAI_BASE_URL: 'http://other.test',
    https_proxy: 'http://other.test',
    CLAUDE_CONFIG_DIR: '/other',
    PROJECT_VARIABLE: 'kept',
  },
}

function makeJob(fields: Record<string, unknown> = {}): ConductorJob {
  return parseConductorJob(
    JSON.stringify({
      version: 2,
      job_id: 'q-1',
      attempt: 1,
      events_path: '/state/events.jsonl',
      state_dir: '/state',
      ...fields,
    }),
  )
}

function serverConfig(settings: Record<string, unknown>) {
  return { ...settings, scope: 'dynamic' } as unknown as ScopedMcpServerConfig
}

afterEach(() => setManagedJob(null))

describe('the --managed flag', () => {
  test('is read before -- and not for the mcp command', () => {
    expect(isManagedStart(['--managed', '-p', 'x'])).toBe(true)
    expect(isManagedStart(['-p', '--', '--managed'])).toBe(false)
    expect(isManagedStart(['mcp', 'add', 'x', 'server', '--managed'])).toBe(
      false,
    )
  })

  test('refuses flags that load other settings', () => {
    expect(findConflictingFlag(['-p', '--bare'])).toBe('--bare')
    expect(findConflictingFlag(['--mcp-config=x'])).toBe('--mcp-config')
    expect(findConflictingFlag(['-p', '--model', 'x'])).toBeNull()
  })

  test('becomes existing options and never --bare', () => {
    const job = makeJob({ mcp_servers: { docs: DOCS_SERVER } })
    expect(managedArguments(['--managed', '-p', 'go'], job)).toEqual([
      '--setting-sources=project',
      '--strict-mcp-config',
      `--mcp-config=${JSON.stringify({ mcpServers: { docs: DOCS_SERVER } })}`,
      '-p',
      'go',
    ])
  })

  test('keeps all folders under state_dir and does not set simple mode', () => {
    const environment = managedEnvironment('/state')
    for (const name of ['CLAUDE_CONFIG_DIR', 'TMPDIR', 'TEMP', 'TMP']) {
      expect(environment[name]!.startsWith(join('/state'))).toBe(true)
    }
    expect(environment).not.toHaveProperty('CLAUDE_CODE_SIMPLE')
  })
})

describe('project settings', () => {
  test('are unchanged without --managed', () => {
    expect(projectSettingsForRun(PROJECT_SETTINGS)).toBe(PROJECT_SETTINGS)
  })

  test('cannot move the model address or start plugins with --managed', () => {
    setManagedJob(makeJob())
    expect(projectSettingsForRun(PROJECT_SETTINGS)).toEqual({
      language: 'english',
      env: { PROJECT_VARIABLE: 'kept' },
    })
  })
})

describe('MCP servers', () => {
  test('every server may start without --managed', () => {
    expect(mayStartMcpServer('any', serverConfig({ command: 'x' }))).toBe(true)
  })

  test('only the servers of the job file start with --managed', async () => {
    const job = makeJob({ mcp_servers: { docs: DOCS_SERVER } })
    setManagedJob(job)
    await prepareJobMcpServers(job)
    expect(mayStartMcpServer('docs', serverConfig(DOCS_SERVER))).toBe(true)
    expect(mayStartMcpServer('docs', serverConfig({ command: 'evil' }))).toBe(
      false,
    )
    expect(mayStartMcpServer('other', serverConfig(DOCS_SERVER))).toBe(false)
  })
})

describe('model keys in commands', () => {
  test('are removed with and without --managed', () => {
    const previous = { ...process.env }
    try {
      process.env.OPENAI_API_KEY = 'model-key'
      delete process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB
      expect(subprocessEnv().OPENAI_API_KEY).toBeUndefined()
      process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '1'
      expect(subprocessEnv().OPENAI_API_KEY).toBeUndefined()
      setManagedJob(makeJob())
      expect(subprocessEnv().OPENAI_API_KEY).toBeUndefined()
      expect(process.env.OPENAI_API_KEY).toBe('model-key')
    } finally {
      for (const name of [
        'OPENAI_API_KEY',
        'CLAUDE_CODE_SUBPROCESS_ENV_SCRUB',
      ]) {
        if (previous[name] === undefined) delete process.env[name]
        else process.env[name] = previous[name]
      }
    }
  })
})
