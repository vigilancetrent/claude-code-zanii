import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import { SEARCH_EXTRA_TOOLS_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SearchExtraToolsTool/constants.js'
import type { Tool } from '../../../Tool.js'
import { buildSchemaNotSentHint } from '../toolExecution.js'

const SWITCHES = [
  'CCZ_PROMPT',
  'ENABLE_SEARCH_EXTRA_TOOLS',
  'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
] as const
const saved = SWITCHES.map(name => process.env[name])
const deferredTool = { name: 'CronCreate' } as unknown as Tool
const coreTool = { name: 'Read' } as unknown as Tool
const loadedTools = [{ name: SEARCH_EXTRA_TOOLS_TOOL_NAME }]

describe('buildSchemaNotSentHint', () => {
  beforeAll(() => {
    process.env.CCZ_PROMPT = 'full'
    delete process.env.ENABLE_SEARCH_EXTRA_TOOLS
    delete process.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS
  })
  afterAll(() => {
    SWITCHES.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
  })

  test('tells the model to search, then run the tool through ExecuteExtraTool', () => {
    const hint = buildSchemaNotSentHint(deferredTool, [], loadedTools)
    expect(hint).toContain(
      `1. ${SEARCH_EXTRA_TOOLS_TOOL_NAME}({"query": "select:CronCreate"})`,
    )
    expect(hint).toContain(
      `2. ${EXECUTE_TOOL_NAME}({"tool_name": "CronCreate", "params": {...}})`,
    )
    expect(hint).not.toContain('Then call CronCreate tool')
  })

  test('gives no hint for a loaded tool or when tool search is missing', () => {
    expect(buildSchemaNotSentHint(coreTool, [], loadedTools)).toBeNull()
    expect(buildSchemaNotSentHint(deferredTool, [], [])).toBeNull()
  })
})
