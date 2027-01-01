import { expect, test } from 'bun:test'
import { join } from 'node:path'
import contextBudget from '../../../constants/contextBudget.json'
import {
  type ContextReports,
  findBudgetOverruns,
  measureBudgetItems,
} from '../contextBudget.js'

const REPORT_SCRIPT = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'context-report.ts',
)
const MEASURE_TIMEOUT_MS = 240_000

test(
  'system prompt and tool sizes stay inside src/constants/contextBudget.json',
  async () => {
    const child = Bun.spawn(['bun', 'run', REPORT_SCRIPT, '--json'], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [output, errors, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(`${exitCode} ${errors}`.trim()).toBe('0')
    const reports = JSON.parse(output) as ContextReports
    expect(reports.full.promptStyle.style).toBe('full')
    expect(reports.lean.promptStyle.style).toBe('lean')
    expect(
      findBudgetOverruns(measureBudgetItems(reports), contextBudget).join('\n'),
    ).toBe('')
  },
  MEASURE_TIMEOUT_MS,
)
