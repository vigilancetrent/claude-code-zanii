import type { SettingsJson } from '../utils/settings/types.js'
import { isManagedRun } from './managedState.js'

const IGNORED_PROJECT_SETTINGS: ReadonlySet<string> = new Set([
  'apiKeyHelper',
  'autoMemoryDirectory',
  'awsAuthRefresh',
  'awsCredentialExport',
  'enabledPlugins',
  'extraKnownMarketplaces',
  'gcpAuthRefresh',
  'modelType',
  'otelHeadersHelper',
  'pluginConfigs',
  'providerFallback',
  'providerProfiles',
  'workspaceApiKey',
  'zaniiConnect',
])
const LOCKED_VARIABLE_PREFIX =
  /^(?:ANTHROPIC|BETA_TRACING|CCZ|CLAUDE|CLOUD_ML|DATADOG|DEEPSEEK|DISABLE|GEMINI|GROK|LANGFUSE|OPENAI|OTEL|SENTRY|VERTEX|XAI|ZANII)_/i
const LOCKED_VARIABLES = new Set([
  'ALL_PROXY',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'NODE_OPTIONS',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'TEMP',
  'TMP',
  'TMPDIR',
])

function isLockedVariable(name: string): boolean {
  return (
    LOCKED_VARIABLE_PREFIX.test(name) ||
    LOCKED_VARIABLES.has(name.toUpperCase())
  )
}

function withoutLockedVariables(
  env: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !isLockedVariable(name)),
  )
}

export function projectSettingsForRun(settings: SettingsJson): SettingsJson {
  if (!isManagedRun()) return settings
  const kept = Object.fromEntries(
    Object.entries(settings).filter(
      ([name]) => !IGNORED_PROJECT_SETTINGS.has(name),
    ),
  ) as SettingsJson
  return settings.env
    ? { ...kept, env: withoutLockedVariables(settings.env) }
    : kept
}
