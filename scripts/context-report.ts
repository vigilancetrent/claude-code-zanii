#!/usr/bin/env bun
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type ContextReports,
  formatContextTables,
  replaceGeneratedBlock,
} from '../src/cli/handlers/contextBudget.ts'
import type { SetupReport } from '../src/cli/handlers/setupReport.ts'
import { getMacroDefines } from './defines.ts'

type Mode = 'full' | 'lean'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const PAGE_PATH = join(
  dirname(SCRIPT_PATH),
  '..',
  'docs',
  'features',
  'model-context.md',
)
const MEASURE_TIMEOUT_MS = 120_000
const INHERITED_SWITCHES =
  /^(CLAUDE_|CCZ_|OPENAI_|ANTHROPIC_|GEMINI_|GROK_|FEATURE_|USER_TYPE$|NODE_ENV$|CI$)/
const MODE_ENV: Record<Mode, Record<string, string>> = {
  full: {},
  lean: {
    CLAUDE_CODE_USE_OPENAI: '1',
    CCZ_PROMPT: 'lean',
    OPENAI_MODEL: 'context-report-model',
  },
}

function defineMacros(): void {
  const macros = Object.fromEntries(
    Object.entries(getMacroDefines()).map(([name, json]) => [
      name.replace('MACRO.', ''),
      JSON.parse(json),
    ]),
  )
  ;(globalThis as unknown as { MACRO: Record<string, string> }).MACRO = macros
}

async function measureThisProcess(): Promise<SetupReport> {
  defineMacros()
  const { enableConfigs } = await import('../src/utils/config.ts')
  enableConfigs()
  const { collectSetupInput } = await import(
    '../src/cli/handlers/setupReportInput.ts'
  )
  const { buildSetupReport } = await import(
    '../src/cli/handlers/setupReport.ts'
  )
  return buildSetupReport(await collectSetupInput())
}

function cleanEnv(mode: Mode, emptyFolder: string): Record<string, string> {
  const kept = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && !INHERITED_SWITCHES.test(entry[0]),
  )
  return {
    ...Object.fromEntries(kept),
    ...MODE_ENV[mode],
    CLAUDE_CONFIG_DIR: emptyFolder,
  }
}

function measureInCleanProcess(mode: Mode, emptyFolder: string): SetupReport {
  const child = Bun.spawnSync(['bun', 'run', SCRIPT_PATH, '--measure'], {
    cwd: emptyFolder,
    env: cleanEnv(mode, emptyFolder),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: MEASURE_TIMEOUT_MS,
  })
  if (child.exitCode !== 0)
    throw new Error(
      `Measuring the ${mode} prompt failed: ${child.stderr.toString().trim()}`,
    )
  return JSON.parse(child.stdout.toString()) as SetupReport
}

function measureBothModes(): ContextReports {
  const emptyFolder = mkdtempSync(join(tmpdir(), 'ccz-context-report-'))
  try {
    return {
      full: measureInCleanProcess('full', emptyFolder),
      lean: measureInCleanProcess('lean', emptyFolder),
    }
  } finally {
    rmSync(emptyFolder, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const flags = new Set(process.argv.slice(2))
  if (flags.has('--measure')) {
    process.stdout.write(JSON.stringify(await measureThisProcess()))
    process.exit(0)
  }
  const reports = measureBothModes()
  if (flags.has('--json')) {
    process.stdout.write(JSON.stringify(reports))
    return
  }
  const tables = formatContextTables(reports)
  console.log(tables)
  writeFileSync(
    PAGE_PATH,
    replaceGeneratedBlock(readFileSync(PAGE_PATH, 'utf8'), tables),
  )
  console.log(`\nWrote ${PAGE_PATH}`)
}

await main()
