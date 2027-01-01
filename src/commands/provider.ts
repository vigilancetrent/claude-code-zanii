import type { Command } from '../commands.js'
import type { LocalCommandCall } from '../types/command.js'
import {
  checkSavedServer,
  type ServerCheckFetch,
} from './providerServerCheck.js'
import { updateSettingsForSource } from '../utils/settings/settings.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import { applyConfigEnvironmentVariables } from '../utils/managedEnv.js'
import {
  activateConnection,
  currentConnectionName,
  getFallbackOrder,
  getFallbackState,
  listConnections,
  type Profile,
  removeProfile,
  saveProfile,
  setFallbackOrder,
} from '../utils/model/connections.js'

function getEnvVarForProvider(provider: string): string {
  switch (provider) {
    case 'bedrock':
      return 'CLAUDE_CODE_USE_BEDROCK'
    case 'vertex':
      return 'CLAUDE_CODE_USE_VERTEX'
    case 'foundry':
      return 'CLAUDE_CODE_USE_FOUNDRY'
    case 'gemini':
      return 'CLAUDE_CODE_USE_GEMINI'
    case 'grok':
      return 'CLAUDE_CODE_USE_GROK'
    default:
      throw new Error(`Unknown provider: ${provider}`)
  }
}

// Get merged env: process.env + settings.env (from userSettings)
function getMergedEnv(): Record<string, string> {
  const settings = getSettings_DEPRECATED()
  const merged: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  )
  if (settings?.env) {
    Object.assign(merged, settings.env)
  }
  return merged
}

const USAGE = `Usage:
  /provider                       list connections
  /provider <name>                switch: claude, chatgpt, kimi or a saved server
  /provider add <name> <url> [model] [key=env:<VARIABLE>] [parallel=<n>] [temp=<n>] [thinking=on|off] [prompt=lean|full]
                                  saves the server, then asks it for its model list
                                  key=env:<VARIABLE> reads the key from an environment variable
                                  key=<key> also works, but the key stays in the prompt history
  /provider-key <name>            type the key of a saved server with hidden input
  /provider remove <name>         forget a saved server
  /provider logout <name>         sign out of one: claude, chatgpt or kimi
  /provider fallback <a,b,c>|off  order to try when one hits its usage limit`

const ENV_KEY_PREFIX = 'env:'

export function readServerOptions(
  words: string[],
): Omit<Profile, 'baseUrl'> | string {
  const options: Omit<Profile, 'baseUrl'> = {}
  for (const word of words) {
    const [, name, value = ''] = /^([a-z]+)=(.*)$/.exec(word) ?? []
    if (!name) options.model = word
    else if (name === 'key' && value.startsWith(ENV_KEY_PREFIX)) {
      const variable = value.slice(ENV_KEY_PREFIX.length)
      const fromEnv = process.env[variable]
      if (!fromEnv) return `Environment variable ${variable} is not set.`
      options.apiKey = fromEnv
    } else if (name === 'key') options.apiKey = value
    else if (name === 'parallel' && /^[1-9]\d?$/.test(value))
      options.maxParallel = Number(value)
    else if (
      name === 'temp' &&
      value !== '' &&
      Number(value) >= 0 &&
      Number(value) <= 2
    )
      options.temperature = Number(value)
    else if (name === 'thinking' && (value === 'on' || value === 'off'))
      options.thinking = value
    else if (name === 'prompt' && (value === 'lean' || value === 'full'))
      options.prompt = value
    else return `Not understood: ${word}\n\n${USAGE}`
  }
  return options
}

async function listText(): Promise<string> {
  const rows = await listConnections()
  const order = getFallbackOrder()
  const state = getFallbackState()
  const lines = rows.map(
    r =>
      `${r.active ? '*' : ' '} ${r.name.padEnd(12)} ${r.signedIn ? (r.kind === 'profile' ? 'saved' : 'signed in') : 'not signed in'}`,
  )
  if (!rows.some(r => r.active)) lines.push(`* ${currentConnectionName()}`)
  lines.push('', `Fallback: ${order.length ? order.join(' > ') : 'off'}`)
  if (state)
    lines.push(
      `${state.from} hit its limit; trying it again after ${new Date(state.until).toLocaleTimeString()}.`,
    )
  return `${lines.join('\n')}\n\n${USAGE}`
}

export async function connectionCommand(
  raw: string,
  fetchImpl?: ServerCheckFetch,
): Promise<string | undefined> {
  const [verb = '', ...rest] = raw.split(/\s+/)
  const word = verb.toLowerCase()
  if (!word) return listText()
  if (word === 'help') return USAGE
  if (word === 'add') {
    const [name, baseUrl, ...more] = rest
    if (!name || !baseUrl) return USAGE
    const options = readServerOptions(more)
    if (typeof options === 'string') return options
    const profile = { baseUrl, ...options }
    saveProfile(name, profile)
    const saved = name.toLowerCase()
    const check = await checkSavedServer(profile, fetchImpl)
    const keyHint =
      !options.apiKey && check.startsWith('Not reachable')
        ? `\nIf the server needs a key, type it with hidden input: /provider-key ${saved}`
        : ''
    return `Saved ${saved} (${baseUrl}). Switch with /provider ${saved}.\n${check}${keyHint}`
  }
  if (word === 'remove') {
    const name = rest[0] ?? ''
    return removeProfile(name)
      ? `Removed ${name.toLowerCase()}.`
      : `No saved server named ${name}.`
  }
  if (word === 'logout') {
    const name = (rest[0] ?? '').toLowerCase()
    if (name === 'chatgpt') {
      const { removeChatGPTAuth } = await import(
        '../services/api/openai/chatgptAuth.js'
      )
      const { clearChatGPTModelCatalog } = await import(
        '../services/api/openai/chatgptModels.js'
      )
      const { warning } = await removeChatGPTAuth()
      clearChatGPTModelCatalog()
      return `Signed out of ChatGPT.${warning ? ` ${warning}` : ''}`
    }
    if (name === 'kimi') {
      const { removeKimiAuth } = await import(
        '../services/api/openai/kimiAuth.js'
      )
      const { warning } = await removeKimiAuth()
      return `Signed out of Kimi.${warning ? ` ${warning}` : ''}`
    }
    if (name === 'claude') {
      const { performLogout } = await import('./logout/logout.js')
      const { warning } = await performLogout({
        clearOnboarding: false,
        keepOtherProviders: true,
      })
      return `Signed out of Claude.${warning ? ` ${warning}` : ''}`
    }
    return USAGE
  }
  if (word === 'fallback') {
    const list = rest.join(',').toLowerCase()
    if (!list || list === 'off') {
      setFallbackOrder([])
      return 'Fallback is off.'
    }
    const names = [...new Set(list.split(/[,\s>]+/).filter(Boolean))]
    const known = new Set((await listConnections()).map(c => c.name))
    const unknown = names.filter(n => !known.has(n))
    if (unknown.length) return `Unknown: ${unknown.join(', ')}.\n\n${USAGE}`
    setFallbackOrder(names)
    return `Fallback order: ${names.join(' > ')}. When one hits its usage limit the next signed-in one is used.`
  }
  const known = (await listConnections()).find(c => c.name === word)
  if (!known) return undefined
  await activateConnection(word)
  return `Now using ${word}.`
}

const call: LocalCommandCall = async (args, _context) => {
  try {
    const handled = await connectionCommand(args.trim())
    if (handled !== undefined) return { type: 'text', value: handled }
  } catch (error) {
    return {
      type: 'text',
      value: error instanceof Error ? error.message : String(error),
    }
  }
  const arg = args.trim().toLowerCase()

  // unset - clear settings, fallback to env vars
  if (arg === 'unset') {
    updateSettingsForSource('userSettings', { modelType: undefined })
    // Also clear all provider-specific env vars to prevent conflicts
    delete process.env.CLAUDE_CODE_USE_BEDROCK
    delete process.env.CLAUDE_CODE_USE_VERTEX
    delete process.env.CLAUDE_CODE_USE_FOUNDRY
    delete process.env.CLAUDE_CODE_USE_OPENAI
    delete process.env.CLAUDE_CODE_USE_GEMINI
    delete process.env.CLAUDE_CODE_USE_GROK
    return {
      type: 'text',
      value: 'API provider cleared (will use environment variables).',
    }
  }

  // Validate provider
  const validProviders = [
    'anthropic',
    'openai',
    'gemini',
    'grok',
    'bedrock',
    'vertex',
    'foundry',
  ]
  if (!validProviders.includes(arg)) {
    return {
      type: 'text',
      value: `Invalid provider: ${arg}\nValid: ${validProviders.join(', ')}`,
    }
  }

  // Check env vars when switching to openai (including settings.env)
  if (arg === 'openai') {
    const mergedEnv = getMergedEnv()
    const hasChatGPTAuth = mergedEnv.OPENAI_AUTH_MODE === 'chatgpt'
    const hasKey = !!mergedEnv.OPENAI_API_KEY
    const hasUrl = !!mergedEnv.OPENAI_BASE_URL
    if (!hasChatGPTAuth && (!hasKey || !hasUrl)) {
      updateSettingsForSource('userSettings', { modelType: 'openai' })
      const missing = []
      if (!hasKey) missing.push('OPENAI_API_KEY')
      if (!hasUrl) missing.push('OPENAI_BASE_URL')
      return {
        type: 'text',
        value: `Switched to OpenAI provider.\nWarning: Missing env vars: ${missing.join(', ')}\nConfigure them via /login or set manually.`,
      }
    }
  }

  // Check env vars when switching to grok (including settings.env)
  if (arg === 'grok') {
    const mergedEnv = getMergedEnv()
    const hasKey = !!(mergedEnv.GROK_API_KEY || mergedEnv.XAI_API_KEY)
    if (!hasKey) {
      updateSettingsForSource('userSettings', { modelType: 'grok' })
      return {
        type: 'text',
        value: `Switched to Grok provider.\nWarning: Missing env var: GROK_API_KEY (or XAI_API_KEY)\nConfigure it via settings.json env or set manually.`,
      }
    }
  }

  // Check env vars when switching to gemini (including settings.env)
  if (arg === 'gemini') {
    const mergedEnv = getMergedEnv()
    const hasKey = !!mergedEnv.GEMINI_API_KEY
    // GEMINI_BASE_URL is optional (has default)
    if (!hasKey) {
      updateSettingsForSource('userSettings', { modelType: 'gemini' })
      return {
        type: 'text',
        value: `Switched to Gemini provider.\nWarning: Missing env var: GEMINI_API_KEY\nConfigure it via /login or set manually.`,
      }
    }
  }

  // Handle different provider types
  // - 'anthropic', 'openai', 'gemini' are stored in settings.json (persistent)
  // - 'bedrock', 'vertex', 'foundry' are env-only (do NOT touch settings.json)
  if (
    arg === 'anthropic' ||
    arg === 'openai' ||
    arg === 'gemini' ||
    arg === 'grok'
  ) {
    // Clear any cloud provider env vars to avoid conflicts
    delete process.env.CLAUDE_CODE_USE_BEDROCK
    delete process.env.CLAUDE_CODE_USE_VERTEX
    delete process.env.CLAUDE_CODE_USE_FOUNDRY
    delete process.env.CLAUDE_CODE_USE_OPENAI
    delete process.env.CLAUDE_CODE_USE_GEMINI
    delete process.env.CLAUDE_CODE_USE_GROK
    // Update settings.json
    updateSettingsForSource('userSettings', { modelType: arg })
    // Ensure settings.env gets applied to process.env
    applyConfigEnvironmentVariables()
    return { type: 'text', value: `API provider set to ${arg}.` }
  } else {
    // Cloud providers: set env vars only, do NOT touch settings.json
    delete process.env.CLAUDE_CODE_USE_OPENAI
    delete process.env.OPENAI_API_KEY
    delete process.env.OPENAI_BASE_URL
    delete process.env.CLAUDE_CODE_USE_GEMINI
    delete process.env.CLAUDE_CODE_USE_GROK
    process.env[getEnvVarForProvider(arg)] = '1'
    // Do not modify settings.json - cloud providers controlled solely by env vars
    applyConfigEnvironmentVariables()
    return {
      type: 'text',
      value: `API provider set to ${arg} (via environment variable).`,
    }
  }
}

const provider = {
  type: 'local',
  name: 'provider',
  description:
    'List and switch connections (claude, chatgpt, kimi, saved servers) and set the usage-limit fallback',
  aliases: ['api'],
  argumentHint:
    '[name|add|remove|logout|fallback|anthropic|openai|gemini|grok|bedrock|vertex|foundry|unset]',
  supportsNonInteractive: true,
  load: () => Promise.resolve({ call }),
} satisfies Command

export default provider
