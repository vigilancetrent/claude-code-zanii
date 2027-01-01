import { isManagedRun } from '../conductor/managedState.js'
import { isEnvTruthy } from './envUtils.js'
import { logError } from './log.js'
import { getSettingsForSource } from './settings/settings.js'

/**
 * Env vars to strip from subprocess environments when running inside GitHub
 * Actions. This prevents prompt-injection attacks from exfiltrating secrets
 * via shell expansion (e.g., ${ANTHROPIC_API_KEY}) in Bash tool commands.
 *
 * The parent claude process keeps these vars (needed for API calls, lazy
 * credential reads). Only child processes (bash, shell snapshot, MCP stdio, LSP, hooks) are scrubbed.
 *
 * GITHUB_TOKEN / GH_TOKEN are intentionally NOT scrubbed — wrapper scripts
 * (gh.sh) need them to call the GitHub API. That token is job-scoped and
 * expires when the workflow ends.
 */
const GHA_SUBPROCESS_SCRUB = [
  // Anthropic auth — claude re-reads these per-request, subprocesses don't need them
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_CUSTOM_HEADERS',

  // OTLP exporter headers — documented to carry Authorization=Bearer tokens
  // for monitoring backends; read in-process by OTEL SDK, subprocesses never need them
  'OTEL_EXPORTER_OTLP_HEADERS',
  'OTEL_EXPORTER_OTLP_LOGS_HEADERS',
  'OTEL_EXPORTER_OTLP_METRICS_HEADERS',
  'OTEL_EXPORTER_OTLP_TRACES_HEADERS',

  // Cloud provider creds — same pattern (lazy SDK reads)
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'AZURE_CLIENT_SECRET',
  'AZURE_CLIENT_CERTIFICATE_PATH',

  // GitHub Actions OIDC — consumed by the action's JS before claude spawns;
  // leaking these allows minting an App installation token → repo takeover
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_URL',

  // GitHub Actions artifact/cache API — cache poisoning → supply-chain pivot
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_RUNTIME_URL',

  // claude-code-action-specific duplicates — action JS consumes these during
  // prepare, before spawning claude. ALL_INPUTS contains anthropic_api_key as JSON.
  'ALL_INPUTS',
  'OVERRIDE_GITHUB_TOKEN',
  'DEFAULT_WORKFLOW_TOKEN',
  'SSH_SIGNING_KEY',
] as const

const OTHER_MODEL_KEYS = [
  'DEEPSEEK_API_KEY',
  'GEMINI_API_KEY',
  'GROK_API_KEY',
  'OPENAI_API_KEY',
  'XAI_API_KEY',
] as const

// Registered by init.ts after the upstreamproxy module is dynamically imported
// in CCR sessions. Stays undefined in non-CCR startups so we never pull in the
// upstreamproxy module graph (upstreamproxy.ts + relay.ts) via a static import.
let _getUpstreamProxyEnv: (() => Record<string, string>) | undefined

/**
 * Called from init.ts to wire up the proxy env function after the upstreamproxy
 * module has been lazily loaded. Must be called before any subprocess is spawned.
 */
export function registerUpstreamProxyEnvFn(
  fn: () => Record<string, string>,
): void {
  _getUpstreamProxyEnv = fn
}

const MODEL_KEY_NAMES: ReadonlySet<string> = new Set([
  'ANTHROPIC_API_KEY',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_CUSTOM_HEADERS',
  'AWS_BEARER_TOKEN_BEDROCK',
  ...OTHER_MODEL_KEYS,
])
const EVERY_SCRUBBED_NAME: ReadonlySet<string> = new Set([
  ...GHA_SUBPROCESS_SCRUB,
  ...OTHER_MODEL_KEYS,
])

export type ScrubScope = 'model_keys' | 'everything'

function namesToScrub(scope: ScrubScope): ReadonlySet<string> {
  return scope === 'everything' ? EVERY_SCRUBBED_NAME : MODEL_KEY_NAMES
}
const ACTION_INPUT_PREFIX = 'INPUT_'
const BASE_URL_SUFFIX = '_BASE_URL'
const URL_USER_INFO = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i
const KEEP_LIST_SETTING_SOURCES = [
  'policySettings',
  'flagSettings',
  'userSettings',
] as const

export function stripUrlCredentials(value: string): string {
  return value.replace(URL_USER_INFO, '$1')
}

function isScrubbedVariable(upperCaseName: string, scope: ScrubScope): boolean {
  const names = namesToScrub(scope)
  if (names.has(upperCaseName)) return true
  return (
    upperCaseName.startsWith(ACTION_INPUT_PREFIX) &&
    names.has(upperCaseName.slice(ACTION_INPUT_PREFIX.length))
  )
}

export function scrubSubprocessEnv(
  env: NodeJS.ProcessEnv,
  keepNames: readonly string[],
  scope: ScrubScope = 'model_keys',
): NodeJS.ProcessEnv {
  const keep = new Set(keepNames.map(name => name.toUpperCase()))
  const scrubbed: NodeJS.ProcessEnv = { ...env }
  for (const [name, value] of Object.entries(scrubbed)) {
    const upperCaseName = name.toUpperCase()
    if (keep.has(upperCaseName)) continue
    if (isScrubbedVariable(upperCaseName, scope)) {
      delete scrubbed[name]
      continue
    }
    if (value !== undefined && upperCaseName.endsWith(BASE_URL_SUFFIX)) {
      scrubbed[name] = stripUrlCredentials(value)
    }
  }
  return scrubbed
}

function isFullScrubRequested(): boolean {
  return (
    isEnvTruthy(process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB) || isManagedRun()
  )
}

function readSubprocessEnvKeep(): string[] {
  if (isFullScrubRequested()) return []
  try {
    return KEEP_LIST_SETTING_SOURCES.flatMap(
      source => getSettingsForSource(source)?.subprocessEnvKeep ?? [],
    )
  } catch (error) {
    logError(error)
    return []
  }
}

export function subprocessEnv(): NodeJS.ProcessEnv {
  const proxyEnv = _getUpstreamProxyEnv?.() ?? {}
  return scrubSubprocessEnv(
    { ...process.env, ...proxyEnv },
    readSubprocessEnvKeep(),
    isFullScrubRequested() ? 'everything' : 'model_keys',
  )
}
