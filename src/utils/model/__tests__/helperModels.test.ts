import { describe, expect, test } from 'bun:test'
import { relative, resolve } from 'path'
import {
  describeUnservedHelperModel,
  findUnservedHelperModels,
  isPlainOpenAIServer,
  pickServedModel,
  resolveOpenAITierModel,
} from '../helperModels.js'

const PROJECT_ROOT = resolve(__dirname, '..', '..', '..', '..')
const RUNNER_ABS = resolve(__dirname, 'helperModelRouting.runner.ts')
const RUNNER_REL = './' + relative(PROJECT_ROOT, RUNNER_ABS).replace(/\\/g, '/')

const SERVED = ['qwen-coder', 'qwen-small']

describe('resolveOpenAITierModel', () => {
  const cases: Array<{
    name: string
    tierOverride?: string
    mainChoice?: string | null
    primaryModel?: string
    expected: string | undefined
  }> = [
    { name: 'nothing set', expected: undefined },
    { name: 'only OPENAI_MODEL', primaryModel: 'main', expected: 'main' },
    { name: 'only a /model choice', mainChoice: 'picked', expected: 'picked' },
    {
      name: 'a /model choice beats OPENAI_MODEL',
      mainChoice: 'picked',
      primaryModel: 'main',
      expected: 'picked',
    },
    {
      name: 'only the tier variable',
      tierOverride: 'small',
      expected: 'small',
    },
    {
      name: 'the tier variable beats OPENAI_MODEL',
      tierOverride: 'small',
      primaryModel: 'main',
      expected: 'small',
    },
    {
      name: 'the tier variable beats a /model choice',
      tierOverride: 'small',
      mainChoice: 'picked',
      expected: 'small',
    },
    {
      name: 'the tier variable beats everything',
      tierOverride: 'small',
      mainChoice: 'picked',
      primaryModel: 'main',
      expected: 'small',
    },
    {
      name: 'a tier name as the /model choice is skipped',
      mainChoice: 'sonnet',
      primaryModel: 'main',
      expected: 'main',
    },
    {
      name: 'the context window tag is dropped from the choice',
      mainChoice: 'picked[1m]',
      expected: 'picked',
    },
    { name: 'a null choice', mainChoice: null, expected: undefined },
  ]
  for (const { name, expected, ...params } of cases) {
    test(name, () => {
      expect(resolveOpenAITierModel(params)).toBe(expected)
    })
  }
})

describe('isPlainOpenAIServer', () => {
  test('is true only for the openai provider without a sign-in', () => {
    expect(isPlainOpenAIServer('openai', undefined)).toBe(true)
    expect(isPlainOpenAIServer('openai', 'chatgpt')).toBe(false)
    expect(isPlainOpenAIServer('openai', 'kimi')).toBe(false)
    expect(isPlainOpenAIServer('firstParty', undefined)).toBe(false)
    expect(isPlainOpenAIServer('bedrock', undefined)).toBe(false)
    expect(isPlainOpenAIServer('gemini', undefined)).toBe(false)
  })
})

describe('pickServedModel', () => {
  test('keeps a model the server lists', () => {
    expect(pickServedModel('qwen-small', 'qwen-coder', SERVED)).toBe(
      'qwen-small',
    )
    expect(pickServedModel('QWEN-small[1m]', 'qwen-coder', SERVED)).toBe(
      'QWEN-small[1m]',
    )
  })

  test('falls back when the server does not list the model', () => {
    expect(pickServedModel('gpt-4o-mini', 'qwen-coder', SERVED)).toBe(
      'qwen-coder',
    )
  })

  test('keeps the model when the list is unknown or empty', () => {
    expect(pickServedModel('gpt-4o-mini', 'qwen-coder', null)).toBe(
      'gpt-4o-mini',
    )
    expect(pickServedModel('gpt-4o-mini', 'qwen-coder', [])).toBe('gpt-4o-mini')
  })
})

describe('findUnservedHelperModels', () => {
  const settings = [
    { source: 'CLAUDE_CODE_SUBAGENT_MODEL', model: 'missing-model' },
    { source: 'OPENAI_DEFAULT_HAIKU_MODEL', model: 'qwen-small' },
    { source: 'OPENAI_DEFAULT_SONNET_MODEL', model: undefined },
    { source: 'OPENAI_DEFAULT_OPUS_MODEL', model: 'opus' },
    { source: 'The planModel setting', model: 'other-missing[1m]' },
  ]

  test('reports each configured name the server does not list', () => {
    expect(findUnservedHelperModels(settings, SERVED)).toEqual([
      { source: 'CLAUDE_CODE_SUBAGENT_MODEL', model: 'missing-model' },
      { source: 'The planModel setting', model: 'other-missing' },
    ])
  })

  test('reports nothing when the list could not be fetched', () => {
    expect(findUnservedHelperModels(settings, null)).toEqual([])
    expect(findUnservedHelperModels(settings, [])).toEqual([])
  })

  test('the warning names the variable, the model and the served models', () => {
    const text = describeUnservedHelperModel(
      { source: 'CLAUDE_CODE_SUBAGENT_MODEL', model: 'missing-model' },
      SERVED,
    )
    expect(text).toContain('CLAUDE_CODE_SUBAGENT_MODEL')
    expect(text).toContain('missing-model')
    expect(text).toContain('qwen-coder, qwen-small')
  })

  test('a long server list is cut short', () => {
    const many = Array.from({ length: 30 }, (_, index) => `model-${index}`)
    const text = describeUnservedHelperModel(
      { source: 'X', model: 'missing' },
      many,
    )
    expect(text).toContain('and 18 more')
    expect(text).not.toContain('model-29')
  })
})

describe('helper model routing', () => {
  test('runs the routing checks in an isolated process', async () => {
    const proc = Bun.spawn([process.execPath, 'test', RUNNER_REL], {
      cwd: PROJECT_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const code = await proc.exited
    if (code !== 0) {
      const stderr = await new Response(proc.stderr).text()
      const stdout = await new Response(proc.stdout).text()
      throw new Error(
        `helper model routing subprocess failed (exit ${code}):\n${(stderr + '\n' + stdout).slice(-5000)}`,
      )
    }
    expect(code).toBe(0)
  }, 60_000)
})
