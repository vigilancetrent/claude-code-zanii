import { describe, expect, test } from 'bun:test'
import {
  buildSetupReport,
  describeEnvSource,
  describeModelSource,
  describePromptStyle,
  describeProviderSource,
  formatSetupReport,
  hostOnly,
  type SetupInput,
} from '../setupReport.js'

const FAKE_KEY = 'sk-fake-secret-12345'

const input: SetupInput = {
  provider: { value: 'openai', source: 'settings modelType' },
  model: { value: 'qwen4-35b', source: 'settings env OPENAI_MODEL' },
  serverUrl: `http://user:${FAKE_KEY}@gpu.example.com:8000/v1?api_key=${FAKE_KEY}`,
  lean: { provider: 'openai', model: 'qwen4-35b' },
  systemPrompt: ['You are an agent.\nBe short.', '# Environment\ncwd: /repo'],
  loadedTools: [
    { name: 'Read', description: 'Read a file.', schema: { type: 'object' } },
    {
      name: 'Bash',
      description: 'Run a shell command and return its output.',
      schema: { type: 'object', properties: { command: { type: 'string' } } },
    },
  ],
  deferredToolNames: ['WebSearch', 'Agent'],
  contextWindow: { value: 32768, source: 'model list from the server' },
  outputLimit: { value: 8192, source: 'environment OPENAI_MAX_TOKENS' },
  effort: { value: 'medium', source: 'default for this model' },
  estimateTokens: text => Math.round(text.length / 4),
}

describe('buildSetupReport', () => {
  const report = buildSetupReport(input)

  test('lists every prompt section and the sizes add up', () => {
    expect(report.systemPrompt.sections).toEqual([
      { name: 'You are an agent.', chars: input.systemPrompt[0]!.length },
      { name: 'Environment', chars: input.systemPrompt[1]!.length },
    ])
    expect(report.systemPrompt.chars).toBe(input.systemPrompt.join('').length)
    expect(report.systemPrompt.estimatedTokens).toBe(
      Math.round(report.systemPrompt.chars / 4),
    )
  })

  test('sorts tools largest first and totals them', () => {
    expect(report.loadedTools.tools.map(tool => tool.name)).toEqual([
      'Bash',
      'Read',
    ])
    const read = input.loadedTools[0]!
    expect(report.loadedTools.tools[1]!.chars).toBe(
      read.description.length + JSON.stringify(read.schema).length,
    )
    expect(report.loadedTools.chars).toBe(
      report.loadedTools.tools.reduce((sum, tool) => sum + tool.chars, 0),
    )
    expect(report.loadedTools.count).toBe(2)
  })

  test('counts and names the deferred tools', () => {
    expect(report.deferredTools).toEqual({
      count: 2,
      names: ['Agent', 'WebSearch'],
    })
  })

  test('never prints a key from the server address', () => {
    const json = JSON.stringify(report)
    const text = formatSetupReport(report)
    expect(json).not.toContain(FAKE_KEY)
    expect(text).not.toContain(FAKE_KEY)
    expect(report.provider.host).toBe('gpu.example.com:8000')
  })

  test('JSON output parses back to the same report', () => {
    expect(JSON.parse(JSON.stringify(report, null, 2))).toEqual(report)
  })

  test('the readable report names the main facts', () => {
    const text = formatSetupReport(report)
    expect(text).toContain('Provider: openai (settings modelType)')
    expect(text).toContain('Prompt style: lean')
    expect(text).toContain('Context window: 32768 tokens')
    expect(text).toContain('Deferred tools (found through tool search): 2')
  })
})

describe('hostOnly', () => {
  test('returns null for a missing or broken address', () => {
    expect(hostOnly(undefined)).toBeNull()
    expect(hostOnly(`not a url ${FAKE_KEY}`)).toBeNull()
  })
})

describe('describePromptStyle', () => {
  test('gives the reason for each way the style is chosen', () => {
    const qwen = { provider: 'openai', model: 'qwen4-35b' }
    expect(describePromptStyle(qwen)).toEqual({
      style: 'lean',
      reason: 'OPENAI_MODEL qwen4-35b matches an open model name',
    })
    expect(describePromptStyle({ ...qwen, override: 'full' })).toEqual({
      style: 'full',
      reason: 'CCZ_PROMPT=full override',
    })
    expect(
      describePromptStyle({
        provider: 'openai',
        model: 'gpt-5',
        serverSetting: 'lean',
      }),
    ).toEqual({
      style: 'lean',
      reason: 'server profile sets prompt to lean',
    })
    expect(describePromptStyle({ ...qwen, signedIn: true }).style).toBe('full')
    expect(describePromptStyle({ ...qwen, provider: 'firstParty' })).toEqual({
      style: 'full',
      reason: 'provider firstParty always gets the full prompt',
    })
  })
})

describe('sources', () => {
  const settingsEnv = { OPENAI_MODEL: 'qwen4-35b' }
  const env = { OPENAI_MODEL: 'qwen4-35b', CLAUDE_CODE_USE_GROK: '1' }
  const envSource = (name: string): string =>
    describeEnvSource(name, settingsEnv, env)

  test('tells settings env from the shell environment', () => {
    expect(envSource('OPENAI_MODEL')).toBe('settings env OPENAI_MODEL')
    expect(envSource('CLAUDE_CODE_USE_GROK')).toBe(
      'environment CLAUDE_CODE_USE_GROK',
    )
  })

  test('names where the provider came from', () => {
    expect(describeProviderSource('openai', 'openai', envSource)).toBe(
      'settings modelType',
    )
    expect(describeProviderSource('grok', undefined, envSource)).toBe(
      'environment CLAUDE_CODE_USE_GROK',
    )
    expect(describeProviderSource('firstParty', undefined, envSource)).toBe(
      'built-in default',
    )
  })

  test('names where the model came from, flag first', () => {
    const choice = { provider: 'openai', env, envSource }
    expect(describeModelSource({ ...choice, flagModel: 'x' })).toBe(
      'flag --model',
    )
    expect(describeModelSource({ ...choice, settingsModel: 'opus' })).toBe(
      'settings model',
    )
    expect(describeModelSource(choice)).toBe('settings env OPENAI_MODEL')
    expect(describeModelSource({ ...choice, provider: 'firstParty' })).toBe(
      'built-in default',
    )
  })
})

describe('model profile section', () => {
  test('one line when no profile exists', () => {
    const text = formatSetupReport(buildSetupReport(input))
    expect(text).toContain('Model profile: only kept for OpenAI-style servers')
    const none = formatSetupReport(
      buildSetupReport({ ...input, modelProfile: { path: '/p/x.json' } }),
    )
    expect(none).toContain('Model profile: none for this model.')
  })

  test('shows the chosen prompt style and names the profile as the reason', () => {
    const report = buildSetupReport({
      ...input,
      lean: { provider: 'openai', model: 'muse', profileStyle: 'lean' },
      modelProfile: {
        path: '/p/x.json',
        profile: {
          server: 'http://gpu.example.com:8000/v1',
          model: 'muse',
          declared: {},
          observed: {},
          measured: [],
          chosen: { promptStyle: 'lean' },
        },
      },
    })
    expect(report.promptStyle).toEqual({
      style: 'lean',
      reason: 'model profile chooses lean',
    })
    expect(formatSetupReport(report)).toContain('Chosen: prompt style lean')
  })
})
