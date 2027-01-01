import { describe, expect, test } from 'bun:test'
import {
  type ContextBudget,
  type ContextReports,
  findBudgetOverruns,
  formatContextTables,
  GENERATED_BLOCK_END,
  GENERATED_BLOCK_START,
  measureBudgetItems,
  replaceGeneratedBlock,
} from '../contextBudget.js'
import { sectionPurpose, toolPurpose } from '../contextPurposes.js'
import { buildSetupReport, type SetupInput } from '../setupReport.js'

function reportFor(
  systemPrompt: string[],
  tools: Array<[name: string, description: string]>,
) {
  const input: SetupInput = {
    provider: { value: 'openai', source: 'test' },
    model: { value: 'test-model', source: 'test' },
    lean: { provider: 'openai', model: 'test-model' },
    systemPrompt,
    loadedTools: tools.map(([name, description]) => ({
      name,
      description,
      schema: {},
    })),
    deferredToolNames: [],
    contextWindow: { value: 1000, source: 'test' },
    outputLimit: { value: 100, source: 'test' },
    effort: { value: null, source: 'test' },
    estimateTokens: text => text.length,
  }
  return buildSetupReport(input)
}

const SCHEMA_CHARS = JSON.stringify({}).length
const reports: ContextReports = {
  full: reportFor(
    ['# System\nrules', '# Doing tasks\nhabits'],
    [
      ['Bash', 'x'.repeat(50)],
      ['Read', 'x'.repeat(10)],
    ],
  ),
  lean: reportFor(['You are Claude Code Zanii.'], [['Grep', 'x'.repeat(20)]]),
}
const exactBudget: ContextBudget = {
  fullSystemPromptChars: reports.full.systemPrompt.chars,
  leanSystemPromptChars: reports.lean.systemPrompt.chars,
  fullToolsChars: reports.full.loadedTools.chars,
  leanToolsChars: reports.lean.loadedTools.chars,
  largestToolChars: 50 + SCHEMA_CHARS,
}

describe('measureBudgetItems', () => {
  test('measures both prompts, both tool sets and the largest tool', () => {
    const items = measureBudgetItems(reports)
    expect(
      Object.fromEntries(items.map(item => [item.key, item.chars])),
    ).toEqual(exactBudget)
    expect(items.at(-1)!.label).toContain('Bash')
  })
})

describe('findBudgetOverruns', () => {
  const items = measureBudgetItems(reports)

  test('passes when every size is at its limit', () => {
    expect(findBudgetOverruns(items, exactBudget)).toEqual([])
  })

  test('names the item, the growth and the two ways to fix it', () => {
    const overruns = findBudgetOverruns(items, {
      ...exactBudget,
      leanToolsChars: exactBudget.leanToolsChars - 7,
    })
    expect(overruns).toHaveLength(1)
    expect(overruns[0]).toContain('The tools loaded at start in lean mode')
    expect(overruns[0]).toContain('7 over the limit')
    expect(overruns[0]).toContain('Shorten the text')
    expect(overruns[0]).toContain('"leanToolsChars"')
    expect(overruns[0]).toContain('src/constants/contextBudget.json')
  })

  test('fails when a limit is missing or not a number', () => {
    const { fullToolsChars: _removed, ...withoutOne } = exactBudget
    expect(findBudgetOverruns(items, withoutOne)).toHaveLength(1)
    expect(
      findBudgetOverruns(items, { ...exactBudget, fullToolsChars: '9999999' }),
    ).toHaveLength(1)
  })
})

describe('formatContextTables', () => {
  const tables = formatContextTables(reports)

  test('has one row per section and per tool with size and purpose', () => {
    expect(tables).toContain(
      `| System | ${'# System\nrules'.length} | ${sectionPurpose('System')} |`,
    )
    expect(tables).toContain(
      `| Bash | ${50 + SCHEMA_CHARS} | ${toolPurpose('Bash')} |`,
    )
    expect(tables).toContain(
      `| Grep | ${20 + SCHEMA_CHARS} | ${toolPurpose('Grep')} |`,
    )
    expect(tables).toContain('### Lean prompt: system prompt')
  })
})

describe('purpose notes', () => {
  test('match a section by the start of its name', () => {
    expect(sectionPurpose('Environment')).toContain('Working folder')
    expect(sectionPurpose('unknown section')).toContain('No note yet')
  })

  test('cover MCP tools and flag an unknown tool', () => {
    expect(toolPurpose('mcp__slack__send')).toContain('MCP')
    expect(toolPurpose('BrandNewTool')).toContain('No note yet')
  })
})

describe('replaceGeneratedBlock', () => {
  const page = `intro\n${GENERATED_BLOCK_START}\nold\n${GENERATED_BLOCK_END}\noutro\n`

  test('replaces only the text between the markers', () => {
    const updated = replaceGeneratedBlock(page, 'new tables')
    expect(updated).toBe(
      `intro\n${GENERATED_BLOCK_START}\n\nnew tables\n\n${GENERATED_BLOCK_END}\noutro\n`,
    )
    expect(replaceGeneratedBlock(updated, 'new tables')).toBe(updated)
  })

  test('refuses a page without both markers', () => {
    expect(() => replaceGeneratedBlock('no markers', 'tables')).toThrow()
  })
})
