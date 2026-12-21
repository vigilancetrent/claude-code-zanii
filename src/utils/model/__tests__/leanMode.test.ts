import { describe, expect, test } from 'bun:test'
import {
  chooseLeanMode,
  toLeanSkillLine,
  toLeanTool,
  toLeanToolList,
} from '../leanMode.js'

test('lean mode is for open models only, and can be chosen', () => {
  const qwen = { provider: 'openai', model: 'qwen4-35b' }
  expect(chooseLeanMode(qwen)).toBe(true)
  expect(chooseLeanMode({ ...qwen, provider: 'firstParty' })).toBe(false)
  expect(chooseLeanMode({ ...qwen, signedIn: true })).toBe(false)
  expect(chooseLeanMode({ ...qwen, serverSetting: 'full' })).toBe(false)
  expect(
    chooseLeanMode({ ...qwen, serverSetting: 'full', override: 'lean' }),
  ).toBe(true)
  expect(chooseLeanMode({ provider: 'openai', model: 'gpt-5' })).toBe(false)
})

describe('shorter descriptions', () => {
  test('keep names, types and required fields', () => {
    const tool = toLeanTool({
      name: 'mcp__x__y',
      description: `First sentence. ${'More words here. '.repeat(100)}`,
      input_schema: {
        type: 'object',
        required: ['path'],
        properties: {
          path: { type: 'string', description: `Short. ${'x '.repeat(200)}` },
          description: { type: 'string' },
        },
      },
    })
    expect(tool.description.length).toBeLessThanOrEqual(700)
    expect(tool.input_schema.required).toEqual(['path'])
    expect(tool.input_schema.properties.description).toEqual({ type: 'string' })
    expect(
      tool.input_schema.properties.path.description.length,
    ).toBeLessThanOrEqual(163)
  })

  test('connected services are counted, not listed', () => {
    expect(
      toLeanToolList(['Agent', 'mcp__a__one', 'mcp__a__two', 'mcp__b__x']),
    ).toEqual(['Agent', 'mcp__a__* (2 tools)', 'mcp__b__* (1 tools)'])
    expect(toLeanSkillLine('x', 'word '.repeat(60)).length).toBeLessThan(120)
  })
})
