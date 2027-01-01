import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import { SEARCH_EXTRA_TOOLS_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SearchExtraToolsTool/constants.js'
import type { Tools } from '../../Tool.js'
import { getToolCallingRules } from '../prompts.js'

function fakeTools(names: string[], alwaysLoaded: string[] = []): Tools {
  return names.map(name => ({
    name,
    alwaysLoad: alwaysLoaded.includes(name),
  })) as unknown as Tools
}

const SEARCH_TOOLS = [SEARCH_EXTRA_TOOLS_TOOL_NAME, EXECUTE_TOOL_NAME]
const savedPromptStyle = process.env.CCZ_PROMPT

describe('getToolCallingRules', () => {
  beforeAll(() => {
    process.env.CCZ_PROMPT = 'full'
  })
  afterAll(() => {
    if (savedPromptStyle === undefined) delete process.env.CCZ_PROMPT
    else process.env.CCZ_PROMPT = savedPromptStyle
  })

  test('lists only tools that are loaded, never a deferred one', () => {
    const rules = getToolCallingRules(
      fakeTools(
        [
          'Read',
          'Bash',
          'CronList',
          'Config',
          'mcp__slack__send',
          'SendMessage',
          ...SEARCH_TOOLS,
        ],
        ['SendMessage'],
      ),
    )
    const listed = rules!.split('. ')[1]!
    expect(listed).toContain(
      `Read, Bash, SendMessage, ${SEARCH_TOOLS.join(', ')}`,
    )
    expect(listed).not.toContain('CronList')
    expect(listed).not.toContain('Config')
    expect(listed).not.toContain('mcp__slack__send')
  })

  test('states the two-step rule for deferred tools once', () => {
    const rules = getToolCallingRules(fakeTools(['Read', ...SEARCH_TOOLS]))!
    expect(rules.split(`${EXECUTE_TOOL_NAME}({"tool_name"`)).toHaveLength(2)
    expect(rules).toContain(
      'Before telling the user a capability is unavailable, search for it.',
    )
  })

  test('says nothing when tool search is not available', () => {
    expect(
      getToolCallingRules(fakeTools(['Read', 'Bash', 'CronList'])),
    ).toBeNull()
  })
})
