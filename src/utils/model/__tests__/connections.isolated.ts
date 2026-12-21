import { beforeEach, describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../tests/mocks/debug'
import { logMock } from '../../../../tests/mocks/log'

type Store = Record<string, any>
let settings: Store = {}
let config: Store = {}
let chatgptSignedIn = true
let claudeSignedIn = true

const merge = (base: Store, patch: Store): Store => {
  const out: Store = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete out[k]
    else if (v && typeof v === 'object' && !Array.isArray(v))
      out[k] = merge(base[k] ?? {}, v)
    else out[k] = v
  }
  return out
}

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)
mock.module('src/utils/settings/settings.js', () => ({
  getInitialSettings: () => settings,
  getSettings_DEPRECATED: () => settings,
  updateSettingsForSource: (_source: string, patch: Store) => {
    settings = merge(settings, patch)
    return { error: null }
  },
}))
mock.module('src/utils/config.js', () => ({
  getGlobalConfig: () => config,
  saveGlobalConfig: (fn: (c: Store) => Store) => {
    config = fn(config)
  },
}))
mock.module('src/utils/auth.js', () => ({
  getClaudeAIOAuthTokens: () => (claudeSignedIn ? { accessToken: 'x' } : null),
  hasAnthropicApiKeyAuth: () => false,
}))
mock.module('src/services/api/openai/chatgptAuth.js', () => ({
  getChatGPTAuthStatus: async () => ({ loggedIn: chatgptSignedIn }),
}))
mock.module('src/services/api/openai/kimiAuth.js', () => ({
  getKimiAuthStatus: async () => ({ loggedIn: false }),
}))
mock.module('src/services/api/openai/chatgptActivation.js', () => ({
  activateChatGPTSubscription: () => {
    settings = merge(settings, {
      modelType: 'openai',
      env: { OPENAI_AUTH_MODE: 'chatgpt' },
    })
    process.env.OPENAI_AUTH_MODE = 'chatgpt'
  },
}))
mock.module('src/services/api/openai/client.js', () => ({
  clearOpenAIClientCache: () => {},
}))
const refreshedFrom: (string | undefined)[] = []
mock.module('src/utils/model/modelCapabilities.js', () => ({
  refreshModelCapabilities: async () => {
    refreshedFrom.push(process.env.OPENAI_BASE_URL)
  },
}))

const c = await import('../connections.js')

const LIMIT = {
  type: 'assistant',
  error: 'rate_limit',
  message: { content: [{ type: 'text', text: "You've hit your limit" }] },
}
const THROTTLE = {
  type: 'assistant',
  error: 'rate_limit',
  message: { content: [{ type: 'text', text: 'Request rejected (429)' }] },
}
const OK = { type: 'assistant', text: 'ok' }

async function collect(gen: AsyncGenerator<unknown, void>) {
  const out: unknown[] = []
  for await (const item of gen) out.push(item)
  return out
}

beforeEach(() => {
  settings = { modelType: 'anthropic' }
  config = {}
  chatgptSignedIn = true
  claudeSignedIn = true
  for (const k of [
    'OPENAI_AUTH_MODE',
    'OPENAI_BASE_URL',
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'CLAUDE_CODE_USE_OPENAI',
  ])
    delete process.env[k]
})

describe('connections', () => {
  test('without a fallback order a limit is passed through untouched', async () => {
    let runs = 0
    const out = await collect(
      c.withProviderFallback(async function* () {
        runs++
        yield LIMIT
      }),
    )
    expect(out).toEqual([LIMIT])
    expect(runs).toBe(1)
    expect(c.currentConnectionName()).toBe('claude')
  })

  test('a limit moves to the next signed-in connection and the request runs again', async () => {
    c.setFallbackOrder(['claude', 'kimi', 'chatgpt'])
    const seen: string[] = []
    const out = await collect(
      c.withProviderFallback(async function* () {
        seen.push(c.currentConnectionName())
        yield seen.length === 1 ? LIMIT : OK
      }),
    )
    expect(seen).toEqual(['claude', 'chatgpt'])
    expect(out).toEqual([OK])
    expect(config.providerFallbackState.from).toBe('claude')
  })

  test('when nothing else is signed in the limit message is shown', async () => {
    c.setFallbackOrder(['claude', 'chatgpt'])
    chatgptSignedIn = false
    const out = await collect(
      c.withProviderFallback(async function* () {
        yield LIMIT
      }),
    )
    expect(out).toEqual([LIMIT])
    expect(c.currentConnectionName()).toBe('claude')
  })

  test('a short throttle is retried on the same connection before switching', async () => {
    c.setFallbackOrder(['claude', 'chatgpt'])
    const seen: string[] = []
    const waits: number[] = []
    const out = await collect(
      c.withProviderFallback(
        async function* () {
          seen.push(c.currentConnectionName())
          yield seen.length === 1 ? THROTTLE : OK
        },
        async ms => waits.push(ms),
      ),
    )
    expect(seen).toEqual(['claude', 'claude'])
    expect(waits).toEqual([c.THROTTLE_WAITS_MS[0]])
    expect(out).toEqual([OK])
  })

  test('a throttle that does not clear moves on after the waits', async () => {
    c.setFallbackOrder(['claude', 'chatgpt'])
    const seen: string[] = []
    const out = await collect(
      c.withProviderFallback(
        async function* () {
          seen.push(c.currentConnectionName())
          yield seen.at(-1) === 'claude' ? THROTTLE : OK
        },
        async () => {},
      ),
    )
    expect(seen).toEqual(['claude', 'claude', 'claude', 'chatgpt'])
    expect(out).toEqual([OK])
  })

  test('the first connection is used again once its wait is over', async () => {
    c.setFallbackOrder(['claude', 'chatgpt'])
    await c.activateConnection('chatgpt')
    config.providerFallbackState = { from: 'claude', until: 1000 }
    await c.returnToPrimaryIfDue(500)
    expect(c.currentConnectionName()).toBe('chatgpt')
    await c.returnToPrimaryIfDue(2000)
    expect(c.currentConnectionName()).toBe('claude')
    expect(config.providerFallbackState).toBeUndefined()
  })

  test('a saved server is switched to by name and keeps its own address', async () => {
    c.saveProfile('Office-vLLM', {
      baseUrl: 'http://10.0.0.5:8000/v1',
      model: 'qwen',
    })
    await c.activateConnection('office-vllm')
    expect(settings.modelType).toBe('openai')
    expect(process.env.OPENAI_BASE_URL).toBe('http://10.0.0.5:8000/v1')
    expect(process.env.OPENAI_MODEL).toBe('qwen')
    expect(c.currentConnectionName()).toBe('office-vllm')
    await c.activateConnection('claude')
    expect(c.currentConnectionName()).toBe('claude')
    expect(settings.env?.OPENAI_AUTH_MODE).toBeUndefined()
  })

  test('switching to a saved server reads its context size from that server', async () => {
    c.saveProfile('qwen', { baseUrl: 'http://10.0.0.5:8135/v1', model: 'q' })
    refreshedFrom.length = 0
    await c.activateConnection('qwen')
    expect(refreshedFrom).toEqual(['http://10.0.0.5:8135/v1'])
  })

  test('names and addresses are checked', async () => {
    expect(() => c.saveProfile('chatgpt', { baseUrl: 'http://x' })).toThrow()
    expect(() => c.saveProfile('ok', { baseUrl: 'file:///etc' })).toThrow()
    expect(() => c.saveProfile('../x', { baseUrl: 'http://x' })).toThrow()
    await expect(c.activateConnection('nobody')).rejects.toThrow(
      'No connection',
    )
    claudeSignedIn = false
    await expect(c.activateConnection('claude')).rejects.toThrow(
      'Not signed in',
    )
  })
})
