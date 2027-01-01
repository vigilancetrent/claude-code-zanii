import { mkdirSync } from 'fs'
import { isAbsolute, join } from 'path'
import { isEnvTruthy } from '../utils/envUtils.js'
import { exitWithConfigProblem } from './configProblem.js'
import { type ConductorJob, readConductorJobFile } from './jobFile.js'
import { setManagedJob } from './managedState.js'

const MANAGED_FLAG = '--managed'
const END_OF_OPTIONS = '--'
const PASS_THROUGH_SUBCOMMANDS = new Set(['mcp'])
const FLAGS_THAT_LOAD_OTHER_SETTINGS = [
  '--bare',
  '--chrome',
  '--mcp-config',
  '--plugin-dir',
  '--setting-sources',
]
const SETTINGS_OF_MANAGED_MODE: Record<string, string> = {
  CLAUDE_CODE_BALANCE_PROVIDER: 'none',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
  DISABLE_AUTOUPDATER: '1',
  DISABLE_ERROR_REPORTING: '1',
  DISABLE_TELEMETRY: '1',
}
const VARIABLES_REMOVED = [
  'BETA_TRACING_ENDPOINT',
  'CLAUDE_CODE_DEBUG_LOGS_DIR',
  'CLAUDE_CODE_DIAGNOSTICS_FILE',
  'CLAUDE_CODE_ENABLE_TELEMETRY',
  'CLAUDE_CODE_PLUGIN_CACHE_DIR',
  'CLAUDE_CODE_PLUGIN_SEED_DIR',
  'CLAUDE_CODE_SYNC_PLUGIN_INSTALL',
  'DATADOG_API_KEY',
  'ENABLE_AUTOUPDATER',
  'FORCE_AUTOUPDATE_PLUGINS',
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'SENTRY_DSN',
  'ZANII_CONNECT_API_KEY',
]

function optionsOf(args: string[]): string[] {
  const end = args.indexOf(END_OF_OPTIONS)
  return end === -1 ? args : args.slice(0, end)
}

export function isManagedStart(args: string[]): boolean {
  if (PASS_THROUGH_SUBCOMMANDS.has(args[0] ?? '')) return false
  return optionsOf(args).includes(MANAGED_FLAG)
}

export function findConflictingFlag(args: string[]): string | null {
  return (
    FLAGS_THAT_LOAD_OTHER_SETTINGS.find(flag =>
      optionsOf(args).some(arg => arg === flag || arg.startsWith(`${flag}=`)),
    ) ?? null
  )
}

export function mcpServerArguments(job: ConductorJob): string[] {
  const mcpServers = job.mcp_servers ?? {}
  if (Object.keys(mcpServers).length === 0) return []
  return [`--mcp-config=${JSON.stringify({ mcpServers })}`]
}

export function managedArguments(args: string[], job: ConductorJob): string[] {
  const flagIndex = args.indexOf(MANAGED_FLAG)
  return [
    '--setting-sources=project',
    '--strict-mcp-config',
    ...mcpServerArguments(job),
    ...args.filter((_, index) => index !== flagIndex),
  ]
}

export function managedEnvironment(stateDir: string): Record<string, string> {
  const temporaryFolder = join(stateDir, 'tmp')
  return {
    ...SETTINGS_OF_MANAGED_MODE,
    CLAUDE_CONFIG_DIR: join(stateDir, 'config'),
    CLAUDE_CODE_TMPDIR: temporaryFolder,
    TEMP: temporaryFolder,
    TMP: temporaryFolder,
    TMPDIR: temporaryFolder,
  }
}

function readManagedJob(): ConductorJob & { state_dir: string } {
  const job = readConductorJobFile(process.env.CCZ_CONDUCTOR_JOB, {
    managed: true,
  })
  const stateDir = job.state_dir ?? ''
  if (!isAbsolute(stateDir)) {
    throw new Error('field "state_dir" must be an absolute path')
  }
  return { ...job, state_dir: stateDir }
}

function applyEnvironment(stateDir: string): void {
  const environment = managedEnvironment(stateDir)
  mkdirSync(environment.CLAUDE_CONFIG_DIR!, { recursive: true })
  mkdirSync(environment.CLAUDE_CODE_TMPDIR!, { recursive: true })
  for (const name of VARIABLES_REMOVED) delete process.env[name]
  Object.assign(process.env, environment)
}

export function enterManagedMode(): void {
  const args = process.argv.slice(2)
  if (!isEnvTruthy(process.env.CCZ_CONDUCTOR)) {
    exitWithConfigProblem('--managed needs CCZ_CONDUCTOR=1 and a job file')
  }
  const conflictingFlag = findConflictingFlag(args)
  if (conflictingFlag) {
    exitWithConfigProblem(`${conflictingFlag} cannot be used with --managed`)
  }
  try {
    const job = readManagedJob()
    applyEnvironment(job.state_dir)
    process.argv = [...process.argv.slice(0, 2), ...managedArguments(args, job)]
    setManagedJob(job)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    exitWithConfigProblem(`Conductor job file rejected: ${reason}`)
  }
}
