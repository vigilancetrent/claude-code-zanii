import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  resetModelStringsForTestingOnly,
  setMainLoopModelOverride,
} from 'src/bootstrap/state.js'
import {
  resetSettingsCache,
  setSessionSettingsCache,
} from 'src/utils/settings/settingsCache.js'
import { agentModelOptionsForServer, getAgentModel } from '../agent.js'
import { ALL_MODEL_CONFIGS } from '../configs.js'
import { setServedModelIds } from '../helperModels.js'
import {
  getDefaultHaikuModel,
  getDefaultOpusModel,
  getDefaultSonnetModel,
  getSmallFastModel,
} from '../model.js'

const SERVED = ['qwen-coder', 'qwen-small']

describe('agentModelOptionsForServer', () => {
  test('offers inherit and the server models, not Claude tiers', () => {
    expect(agentModelOptionsForServer(SERVED).map(o => o.value)).toEqual([
      'inherit',
      'qwen-coder',
      'qwen-small',
    ])
  })
})

const ENV_KEYS = [
  'CLAUDE_CODE_USE_GEMINI',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_OPENAI',
  'CLAUDE_CODE_USE_GROK',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL_FORCE',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'OPENAI_MODEL',
  'OPENAI_AUTH_MODE',
  'OPENAI_SMALL_FAST_MODEL',
  'OPENAI_DEFAULT_HAIKU_MODEL',
  'OPENAI_DEFAULT_SONNET_MODEL',
  'OPENAI_DEFAULT_OPUS_MODEL',
  'KIMI_MODEL',
] as const

describe('helper model routing', () => {
  const savedEnv: Record<string, string | undefined> = {}

  function useSettings(settings: Record<string, unknown>): void {
    resetSettingsCache()
    setSessionSettingsCache({ settings, errors: [] })
    resetModelStringsForTestingOnly()
  }

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    setMainLoopModelOverride(undefined)
    setServedModelIds(null)
    useSettings({})
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    setMainLoopModelOverride(undefined)
    setServedModelIds(null)
    resetSettingsCache()
    resetModelStringsForTestingOnly()
  })

  test('openai: every tier follows OPENAI_MODEL', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    expect(getDefaultHaikuModel()).toBe('qwen-coder')
    expect(getDefaultSonnetModel()).toBe('qwen-coder')
    expect(getDefaultOpusModel()).toBe('qwen-coder')
    expect(getSmallFastModel()).toBe('qwen-coder')
  })

  test('openai: a /model choice beats OPENAI_MODEL for every tier', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    setMainLoopModelOverride('picked-model')
    expect(getDefaultHaikuModel()).toBe('picked-model')
    expect(getDefaultSonnetModel()).toBe('picked-model')
    expect(getDefaultOpusModel()).toBe('picked-model')
    expect(getSmallFastModel()).toBe('picked-model')
  })

  test('openai: a /model choice is used when OPENAI_MODEL is unset', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    setMainLoopModelOverride('picked-model')
    expect(getDefaultHaikuModel()).toBe('picked-model')
    expect(getAgentModel('haiku', 'picked-model')).toBe('picked-model')
  })

  test('openai: a tier name as the /model choice does not loop', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    setMainLoopModelOverride('sonnet')
    expect(getDefaultHaikuModel()).toBe('qwen-coder')
  })

  test('openai: the tier variable still wins', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    process.env.OPENAI_DEFAULT_HAIKU_MODEL = 'qwen-small'
    setMainLoopModelOverride('picked-model')
    expect(getDefaultHaikuModel()).toBe('qwen-small')
    expect(getDefaultSonnetModel()).toBe('picked-model')
  })

  test('openai: the sideTaskModel setting is the small fast model', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    useSettings({ sideTaskModel: 'qwen-small' })
    expect(getSmallFastModel()).toBe('qwen-small')
  })

  test('openai: an unserved side task model falls back to the main model', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    useSettings({ sideTaskModel: 'not-there' })
    setServedModelIds(SERVED)
    expect(getSmallFastModel()).toBe('qwen-coder')
  })

  test('openai: an unserved helper agent model falls back to the parent', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_MODEL = 'qwen-coder'
    process.env.CLAUDE_CODE_SUBAGENT_MODEL = 'not-there'
    expect(getAgentModel(undefined, 'qwen-coder')).toBe('not-there')
    setServedModelIds(SERVED)
    expect(getAgentModel(undefined, 'qwen-coder')).toBe('qwen-coder')
    process.env.CLAUDE_CODE_SUBAGENT_MODEL = 'qwen-small'
    expect(getAgentModel(undefined, 'qwen-coder')).toBe('qwen-small')
  })

  test('first party: tiers, side tasks and agents are unchanged', () => {
    useSettings({ sideTaskModel: 'qwen-small' })
    setMainLoopModelOverride('claude-opus-4-8')
    setServedModelIds(SERVED)
    expect(getDefaultHaikuModel()).toBe(ALL_MODEL_CONFIGS.haiku55.firstParty)
    expect(getSmallFastModel()).toBe(ALL_MODEL_CONFIGS.haiku55.firstParty)
    expect(getAgentModel('haiku', 'claude-opus-4-8')).toBe(
      ALL_MODEL_CONFIGS.haiku55.firstParty,
    )
  })

  for (const [flag, provider] of [
    ['CLAUDE_CODE_USE_BEDROCK', 'bedrock'],
    ['CLAUDE_CODE_USE_VERTEX', 'vertex'],
    ['CLAUDE_CODE_USE_FOUNDRY', 'foundry'],
  ] as const) {
    test(`${provider}: tiers and side tasks are unchanged`, () => {
      process.env[flag] = '1'
      useSettings({ sideTaskModel: 'qwen-small' })
      setMainLoopModelOverride('some-custom-model')
      setServedModelIds(SERVED)
      expect(getDefaultHaikuModel()).toBe(ALL_MODEL_CONFIGS.haiku45[provider])
      expect(getDefaultSonnetModel()).toBe(ALL_MODEL_CONFIGS.sonnet45[provider])
      expect(getDefaultOpusModel()).toBe(ALL_MODEL_CONFIGS.opus47[provider])
      expect(getSmallFastModel()).toBe(ALL_MODEL_CONFIGS.haiku45[provider])
    })
  }

  test('ChatGPT sign-in: tiers ignore the /model choice and the list', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_AUTH_MODE = 'chatgpt'
    process.env.OPENAI_MODEL = 'qwen-coder'
    setMainLoopModelOverride('picked-model')
    setServedModelIds(SERVED)
    const haiku = getDefaultHaikuModel()
    expect(haiku).not.toBe('picked-model')
    expect(haiku).not.toBe('qwen-coder')
    expect(getSmallFastModel()).toBe(haiku)
    expect(getAgentModel('haiku', 'picked-model')).toBe(haiku)
  })

  test('Kimi sign-in: every tier is the Kimi model', () => {
    process.env.CLAUDE_CODE_USE_OPENAI = '1'
    process.env.OPENAI_AUTH_MODE = 'kimi'
    process.env.KIMI_MODEL = 'kimi-coder'
    setMainLoopModelOverride('picked-model')
    setServedModelIds(SERVED)
    expect(getDefaultHaikuModel()).toBe('kimi-coder')
    expect(getDefaultOpusModel()).toBe('kimi-coder')
    expect(getSmallFastModel()).toBe('kimi-coder')
    expect(getAgentModel('haiku', 'picked-model')).toBe('kimi-coder')
  })
})
