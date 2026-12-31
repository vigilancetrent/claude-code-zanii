import {
  getIsNonInteractiveSession,
  getMainLoopModelOverride,
  setMainLoopModelOverride,
} from '../../bootstrap/state.js'
import { getClaudeAIOAuthTokens, hasAnthropicApiKeyAuth } from '../auth.js'
import { getGlobalConfig, saveGlobalConfig } from '../config.js'
import { isConductorRun } from '../../conductor/runState.js'
import { logForDebugging } from '../debug.js'
import { recordHarnessEvent } from '../harnessEvents.js'
import { createSignal } from '../signal.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../settings/settings.js'
import { refreshModelCapabilities } from './modelCapabilities.js'
import { getAPIProvider } from './providers.js'
import type { ServerProfile } from './serverProfile.js'

export const BUILT_IN = ['claude', 'chatgpt', 'kimi'] as const
export const FALLBACK_RETRY_MS = 30 * 60_000

export type Profile = ServerProfile
export type Connection = {
  name: string
  kind: 'claude' | 'chatgpt' | 'kimi' | 'profile'
  signedIn: boolean
  active: boolean
}

const PROVIDER_ENV = [
  'CLAUDE_CODE_USE_OPENAI',
  'CLAUDE_CODE_USE_GEMINI',
  'CLAUDE_CODE_USE_GROK',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
]
const CLAUDE_MODEL =
  /^(claude|opus|sonnet|haiku|fable|mythos|best|default|opusplan)/i

export function getProfiles(): Record<string, Profile> {
  return (getInitialSettings().providerProfiles ?? {}) as Record<
    string,
    Profile
  >
}

export function currentConnectionName(): string {
  const provider = getAPIProvider()
  if (provider === 'firstParty') return 'claude'
  if (provider !== 'openai') return provider
  const mode = process.env.OPENAI_AUTH_MODE
  if (mode === 'chatgpt' || mode === 'kimi') return mode
  const url = process.env.OPENAI_BASE_URL
  const hit = Object.entries(getProfiles()).find(([, p]) => p.baseUrl === url)
  return hit ? hit[0] : 'openai'
}

async function isSignedIn(name: string): Promise<boolean> {
  if (name === 'claude')
    return Boolean(getClaudeAIOAuthTokens()) || hasAnthropicApiKeyAuth()
  if (name === 'chatgpt') {
    const { getChatGPTAuthStatus } = await import(
      '../../services/api/openai/chatgptAuth.js'
    )
    return (await getChatGPTAuthStatus()).loggedIn
  }
  if (name === 'kimi') {
    const { getKimiAuthStatus } = await import(
      '../../services/api/openai/kimiAuth.js'
    )
    return (await getKimiAuthStatus()).loggedIn
  }
  return Boolean(getProfiles()[name])
}

export async function listConnections(): Promise<Connection[]> {
  const current = currentConnectionName()
  const names = [...BUILT_IN, ...Object.keys(getProfiles())]
  return Promise.all(
    names.map(async name => ({
      name,
      kind: (BUILT_IN as readonly string[]).includes(name)
        ? (name as Connection['kind'])
        : 'profile',
      signedIn: await isSignedIn(name),
      active: name === current,
    })),
  )
}

function clearProviderEnv(): void {
  for (const key of PROVIDER_ENV) delete process.env[key]
}

async function clearOpenAIClient(): Promise<void> {
  const { clearOpenAIClientCache } = await import(
    '../../services/api/openai/client.js'
  )
  clearOpenAIClientCache()
}

export async function activateConnection(name: string): Promise<void> {
  const key = name.trim().toLowerCase()
  if (!(await isSignedIn(key)))
    throw new Error(
      key in getProfiles() || (BUILT_IN as readonly string[]).includes(key)
        ? `Not signed in to ${key}. Use /login first.`
        : `No connection named ${key}.`,
    )
  clearProviderEnv()
  if (key === 'chatgpt') {
    const { activateChatGPTSubscription } = await import(
      '../../services/api/openai/chatgptActivation.js'
    )
    activateChatGPTSubscription()
    return
  }
  if (key === 'kimi') {
    const { activateKimiSubscription } = await import(
      '../../services/api/openai/kimiAuth.js'
    )
    activateKimiSubscription()
    await clearOpenAIClient()
    return
  }
  if (key === 'claude') {
    const env = Object.fromEntries(
      ['OPENAI_AUTH_MODE', ...PROVIDER_ENV].map(k => [k, undefined]),
    )
    const model = getInitialSettings().model
    updateSettingsForSource('userSettings', {
      modelType: 'anthropic',
      env,
      ...(model && !CLAUDE_MODEL.test(model) ? { model: undefined } : {}),
    } as unknown as Parameters<typeof updateSettingsForSource>[1])
    delete process.env.OPENAI_AUTH_MODE
    const override = getMainLoopModelOverride()
    if (typeof override === 'string' && !CLAUDE_MODEL.test(override))
      setMainLoopModelOverride(undefined)
    void refreshModelCapabilities()
    return
  }
  const profile = getProfiles()[key]!
  const env: Record<string, string | undefined> = {
    OPENAI_AUTH_MODE: undefined,
    OPENAI_BASE_URL: profile.baseUrl,
    OPENAI_API_KEY: profile.apiKey || 'none',
    OPENAI_MODEL: profile.model,
  }
  updateSettingsForSource('userSettings', {
    modelType: 'openai',
    env,
  } as unknown as Parameters<typeof updateSettingsForSource>[1])
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  await clearOpenAIClient()
  await refreshModelCapabilities()
}

export function saveProfile(name: string, profile: Profile): void {
  const key = name.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(key))
    throw new Error('A name has letters, digits, - or _, up to 32.')
  if ((BUILT_IN as readonly string[]).includes(key))
    throw new Error(`${key} is a built-in name.`)
  const url = new URL(profile.baseUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('The address must start with http:// or https://.')
  updateSettingsForSource('userSettings', {
    providerProfiles: { ...getProfiles(), [key]: profile },
  } as unknown as Parameters<typeof updateSettingsForSource>[1])
}

export function removeProfile(name: string): boolean {
  const key = name.trim().toLowerCase()
  const profiles = getProfiles()
  if (!profiles[key]) return false
  const { [key]: _gone, ...rest } = profiles
  updateSettingsForSource('userSettings', {
    providerProfiles: Object.keys(rest).length
      ? { ...rest, [key]: undefined }
      : undefined,
  } as unknown as Parameters<typeof updateSettingsForSource>[1])
  return true
}

export function getFallbackOrder(): string[] {
  return (getInitialSettings().providerFallback ?? []).map(n => n.toLowerCase())
}

export function setFallbackOrder(names: string[]): void {
  updateSettingsForSource('userSettings', {
    providerFallback: names.length ? names : undefined,
  } as unknown as Parameters<typeof updateSettingsForSource>[1])
  if (!names.length) clearFallbackState()
}

export function getFallbackState():
  | { from: string; until: number }
  | undefined {
  return getGlobalConfig().providerFallbackState
}

function clearFallbackState(): void {
  if (getGlobalConfig().providerFallbackState)
    saveGlobalConfig(c => ({ ...c, providerFallbackState: undefined }))
}

export const connectionChanged = createSignal<[string]>()

function announceConnection(text: string): void {
  recordHarnessEvent('provider_fallback', text)
  connectionChanged.emit(text)
  if (getIsNonInteractiveSession()) process.stderr.write(`ccz: ${text}\n`)
}

export async function fallBack(failed: string): Promise<string | null> {
  const order = getFallbackOrder()
  if (!order.length) return null
  const current = currentConnectionName()
  if (current !== failed) return current
  const start = order.indexOf(failed)
  const candidates = [
    ...order.slice(start + 1),
    ...order.slice(0, Math.max(start, 0)),
  ]
  for (const name of candidates) {
    if (name === failed || !(await isSignedIn(name))) continue
    try {
      await activateConnection(name)
    } catch (error) {
      logForDebugging(
        `[provider-fallback] ${name} could not be used: ${String(error)}`,
      )
      continue
    }
    const from = getFallbackState()?.from ?? failed
    saveGlobalConfig(c => ({
      ...c,
      providerFallbackState: { from, until: Date.now() + FALLBACK_RETRY_MS },
    }))
    announceConnection(`${failed} hit its limit. Now using ${name}.`)
    return name
  }
  return null
}

export async function returnToPrimaryIfDue(now = Date.now()): Promise<void> {
  const state = getFallbackState()
  if (!state || now < state.until) return
  clearFallbackState()
  if (currentConnectionName() === state.from || !(await isSignedIn(state.from)))
    return
  try {
    await activateConnection(state.from)
    announceConnection(`Back to ${state.from}.`)
  } catch (error) {
    logForDebugging(
      `[provider-fallback] could not go back to ${state.from}: ${String(error)}`,
    )
  }
}

const EXHAUSTED =
  /hit your limit|usage limit|limit reached|out of (extra usage|credits)|insufficient_quota|exceeded your current quota|credit balance|quota exceeded|billing/i
export const THROTTLE_WAITS_MS = [5_000, 20_000]

function isLimitMessage(item: unknown): boolean {
  const m = item as { type?: string; error?: string } | null
  return m?.type === 'assistant' && m.error === 'rate_limit'
}

export function isUsageExhausted(item: unknown): boolean {
  const content = (item as { message?: { content?: unknown } } | null)?.message
    ?.content
  const text = Array.isArray(content)
    ? content.map(c => (c as { text?: string })?.text ?? '').join(' ')
    : String(content ?? '')
  return EXHAUSTED.test(text)
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export async function* withProviderFallback<T>(
  run: () => AsyncGenerator<T, void>,
  wait: (ms: number) => Promise<unknown> = sleep,
): AsyncGenerator<T, void> {
  if (isConductorRun() || !getFallbackOrder().length) {
    yield* run()
    return
  }
  await returnToPrimaryIfDue()
  let throttles = 0
  for (let tries = 0; ; tries++) {
    const failed = currentConnectionName()
    let held: T | undefined
    let sent = false
    for await (const item of run()) {
      if (!sent && held === undefined && tries < 3 && isLimitMessage(item)) {
        held = item
        continue
      }
      if (held !== undefined) {
        yield held
        held = undefined
      }
      if ((item as { type?: string }).type !== 'system') sent = true
      yield item
    }
    if (held === undefined) return
    if (!isUsageExhausted(held) && throttles < THROTTLE_WAITS_MS.length) {
      const ms = THROTTLE_WAITS_MS[throttles++]!
      logForDebugging(
        `[provider-fallback] ${failed} is throttled, retrying in ${ms / 1000}s`,
      )
      await wait(ms)
      tries--
      continue
    }
    if (!(await fallBack(failed))) {
      yield held
      return
    }
  }
}
