import { setIsInteractive } from '../bootstrap/state.js'
import { getEmptyToolPermissionContext } from '../Tool.js'
import { getTools } from '../tools.js'
import { enableConfigs } from '../utils/config.js'
import { EFFORT_LEVELS } from '../utils/effort.js'
import { applySafeConfigEnvironmentVariables } from '../utils/managedEnv.js'
import {
  contextLengthFromModelEntry,
  fetchOpenAICompatibleModelEntries,
  type ModelEntry,
} from '../utils/model/modelCapabilities.js'
import { getAPIProvider } from '../utils/model/providers.js'
import { applyPermissionRulesToPermissionContext } from '../utils/permissions/permissions.js'
import { loadAllPermissionRulesFromDisk } from '../utils/permissions/permissionsLoader.js'
import { EVENTS_FORMAT_VERSION, STOP_CODES } from './eventSchema.js'
import { HANDOVER_VERSION } from './handover.js'
import { SUPPORTED_JOB_VERSION } from './jobFile.js'
import { PROMPT_SECTIONS } from './promptSections.js'

type ServerModel = {
  id: string
  context_tokens: number | null
  max_output_tokens: number | null
}

export type Capabilities = {
  ccz_version: string
  contract_versions: number[]
  events_versions: number[]
  handover_versions: number[]
  tools: string[]
  models: ServerModel[]
  models_status: 'known' | 'unknown'
  effort_levels: string[]
  stop_codes: string[]
  prompt_sections: string[]
  signatures: string[]
}

const COMMAND = 'capabilities'
const JSON_FLAG = '--json'
const OFFLINE_FLAG = '--offline'
const MODEL_LIST_TIMEOUT_MS = 5_000
const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com'
const ANTHROPIC_VERSION = '2023-06-01'
const SIGNATURE_NAME = 'ML-DSA-87'

export function isCapabilitiesCommand(args: string[]): boolean {
  const [command, ...flags] = args
  return (
    command === COMMAND &&
    flags.every(flag => flag === JSON_FLAG || flag === OFFLINE_FLAG)
  )
}

function listTools(): string[] {
  const permissions = applyPermissionRulesToPermissionContext(
    getEmptyToolPermissionContext(),
    loadAllPermissionRulesFromDisk(),
  )
  return getTools(permissions).map(tool => tool.name)
}

function outputLimitOf(entry: ModelEntry): number | null {
  const provider = (entry.top_provider ?? {}) as ModelEntry
  const limits = [
    entry.max_output_tokens,
    entry.max_tokens,
    provider.max_completion_tokens,
  ]
  const limit = limits.map(Number).find(value => value > 0)
  return limit === undefined || !Number.isSafeInteger(limit) ? null : limit
}

async function fetchAnthropicModelEntries(
  signal: AbortSignal,
): Promise<ModelEntry[] | null> {
  const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL } =
    process.env
  if (!ANTHROPIC_API_KEY && !ANTHROPIC_AUTH_TOKEN) return null
  const baseUrl = (ANTHROPIC_BASE_URL || ANTHROPIC_DEFAULT_URL).replace(
    /\/+$/,
    '',
  )
  const response = await fetch(`${baseUrl}/v1/models?limit=1000`, {
    headers: {
      accept: 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      ...(ANTHROPIC_API_KEY && { 'x-api-key': ANTHROPIC_API_KEY }),
      ...(ANTHROPIC_AUTH_TOKEN && {
        authorization: `Bearer ${ANTHROPIC_AUTH_TOKEN}`,
      }),
    },
    signal,
  })
  if (!response.ok) return null
  const body = (await response.json()) as { data?: ModelEntry[] }
  return Array.isArray(body.data) ? body.data : null
}

async function fetchModelEntries(): Promise<ModelEntry[] | null> {
  const signal = AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS)
  const provider = getAPIProvider()
  const hasOwnSignIn = Boolean(process.env.OPENAI_AUTH_MODE)
  if (provider === 'openai' && !hasOwnSignIn) {
    return fetchOpenAICompatibleModelEntries(signal)
  }
  return provider === 'firstParty' ? fetchAnthropicModelEntries(signal) : null
}

async function listModels(): Promise<ServerModel[] | null> {
  try {
    const entries = await fetchModelEntries()
    return (
      entries
        ?.filter(entry => typeof entry?.id === 'string')
        .map(entry => ({
          id: String(entry.id),
          context_tokens: contextLengthFromModelEntry(entry) ?? null,
          max_output_tokens: outputLimitOf(entry),
        })) ?? null
    )
  } catch {
    return null
  }
}

async function listSignatures(): Promise<string[]> {
  try {
    const { ml_dsa87 } = await import('@noble/post-quantum/ml-dsa.js')
    const message = new TextEncoder().encode(SIGNATURE_NAME)
    const { publicKey, secretKey } = ml_dsa87.keygen()
    const signature = ml_dsa87.sign(message, secretKey)
    return ml_dsa87.verify(signature, message, publicKey)
      ? [SIGNATURE_NAME]
      : []
  } catch {
    return []
  }
}

export async function readCapabilities(options: {
  version: string
  isOffline: boolean
}): Promise<Capabilities> {
  enableConfigs()
  applySafeConfigEnvironmentVariables()
  setIsInteractive(false)
  const [models, signatures] = await Promise.all([
    options.isOffline ? null : listModels(),
    listSignatures(),
  ])
  return {
    ccz_version: options.version,
    contract_versions: [SUPPORTED_JOB_VERSION],
    events_versions: [EVENTS_FORMAT_VERSION],
    handover_versions: [HANDOVER_VERSION],
    tools: listTools(),
    models: models ?? [],
    models_status: models ? 'known' : 'unknown',
    effort_levels: [...EFFORT_LEVELS],
    stop_codes: [...STOP_CODES],
    prompt_sections: [...PROMPT_SECTIONS],
    signatures,
  }
}

function describeModel(model: ServerModel): string {
  const context = model.context_tokens ?? 'unknown'
  const output = model.max_output_tokens ?? 'unknown'
  return `${model.id} (context ${context}, output ${output})`
}

export function toPlainLines(capabilities: Capabilities): string {
  return Object.entries({
    ...capabilities,
    models: capabilities.models.map(describeModel),
  })
    .map(([name, value]) => {
      const text = Array.isArray(value) ? value.join(', ') : value
      return `${name}: ${text === '' ? 'none' : text}`
    })
    .join('\n')
}

export async function printCapabilities(
  args: string[],
  version: string,
): Promise<void> {
  const capabilities = await readCapabilities({
    version,
    isOffline: args.includes(OFFLINE_FLAG),
  })
  const text = args.includes(JSON_FLAG)
    ? JSON.stringify(capabilities)
    : toPlainLines(capabilities)
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(`${text}\n`, error =>
      error ? reject(error) : resolve(),
    )
  })
}
