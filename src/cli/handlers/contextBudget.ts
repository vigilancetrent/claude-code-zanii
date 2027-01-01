import { sectionPurpose, toolPurpose } from './contextPurposes.js'
import type { SetupReport } from './setupReport.js'

export const GENERATED_BLOCK_START = '<!-- context-report:start -->'
export const GENERATED_BLOCK_END = '<!-- context-report:end -->'
const BUDGET_FILE = 'src/constants/contextBudget.json'

export type ContextReports = { full: SetupReport; lean: SetupReport }

export type ContextBudget = {
  fullSystemPromptChars: number
  leanSystemPromptChars: number
  fullToolsChars: number
  leanToolsChars: number
  largestToolChars: number
}

export type BudgetItem = {
  key: keyof ContextBudget
  label: string
  chars: number
}

type Sized = { name: string; chars: number }

function largestTool(reports: ContextReports): Sized {
  const tools = [
    ...reports.full.loadedTools.tools,
    ...reports.lean.loadedTools.tools,
  ]
  return tools.reduce(
    (largest, tool) => (tool.chars > largest.chars ? tool : largest),
    { name: 'none', chars: 0 },
  )
}

export function measureBudgetItems(reports: ContextReports): BudgetItem[] {
  const largest = largestTool(reports)
  return [
    {
      key: 'fullSystemPromptChars',
      label: 'The full system prompt',
      chars: reports.full.systemPrompt.chars,
    },
    {
      key: 'leanSystemPromptChars',
      label: 'The lean system prompt',
      chars: reports.lean.systemPrompt.chars,
    },
    {
      key: 'fullToolsChars',
      label: 'The tools loaded at start in full mode',
      chars: reports.full.loadedTools.chars,
    },
    {
      key: 'leanToolsChars',
      label: 'The tools loaded at start in lean mode',
      chars: reports.lean.loadedTools.chars,
    },
    {
      key: 'largestToolChars',
      label: `The largest tool description (${largest.name})`,
      chars: largest.chars,
    },
  ]
}

export function findBudgetOverruns(
  items: BudgetItem[],
  budget: Partial<Record<keyof ContextBudget, unknown>>,
): string[] {
  return items.flatMap(item => {
    const limit = budget[item.key]
    if (typeof limit !== 'number' || !Number.isFinite(limit))
      return [`${BUDGET_FILE} has no number for "${item.key}". Add one.`]
    if (item.chars <= limit) return []
    return [
      `${item.label} grew to ${item.chars} characters, ${item.chars - limit} over the limit of ${limit}. Shorten the text, or raise "${item.key}" in ${BUDGET_FILE} in the same change.`,
    ]
  })
}

function table(
  firstColumn: string,
  rows: Sized[],
  purposeOf: (name: string) => string,
): string[] {
  return [
    `| ${firstColumn} | Characters | What it is for |`,
    '|---|---:|---|',
    ...rows.map(
      row =>
        `| ${row.name.replaceAll('|', '\\|')} | ${row.chars} | ${purposeOf(row.name)} |`,
    ),
  ]
}

function modeTables(title: string, report: SetupReport): string[] {
  const { systemPrompt, loadedTools } = report
  return [
    `### ${title}: system prompt`,
    '',
    `${systemPrompt.chars} characters in ${systemPrompt.sections.length} sections.`,
    '',
    ...table('Section', systemPrompt.sections, sectionPurpose),
    '',
    `### ${title}: tools loaded at start`,
    '',
    `${loadedTools.count} tools, ${loadedTools.chars} characters (description plus parameter schema).`,
    '',
    ...table('Tool', loadedTools.tools, toolPurpose),
  ]
}

export function formatContextTables(reports: ContextReports): string {
  return [
    ...modeTables('Full prompt', reports.full),
    '',
    ...modeTables('Lean prompt', reports.lean),
  ].join('\n')
}

export function replaceGeneratedBlock(page: string, tables: string): string {
  const start = page.indexOf(GENERATED_BLOCK_START)
  const end = page.indexOf(GENERATED_BLOCK_END)
  if (start === -1 || end < start)
    throw new Error(
      `The page needs a ${GENERATED_BLOCK_START} line followed by a ${GENERATED_BLOCK_END} line.`,
    )
  return `${page.slice(0, start)}${GENERATED_BLOCK_START}\n\n${tables}\n\n${page.slice(end)}`
}
