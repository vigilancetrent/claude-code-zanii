import { readRunFile, type Result, type RunFile } from './results'

const Z_95_PERCENT = 1.959964
const MAX_CELL_CHARS = 200
const BUSY_MODEL_SHARE = 0.5
const BUSY_TIMEOUT = 'timeout, machine may have been busy'

export function wilsonRange(
  passed: number,
  runs: number,
): { low: number; high: number } {
  if (runs === 0) return { low: 0, high: 1 }
  const share = passed / runs
  const square = Z_95_PERCENT ** 2
  const center = share + square / (2 * runs)
  const spread =
    Z_95_PERCENT *
    Math.sqrt((share * (1 - share)) / runs + square / (4 * runs ** 2))
  const scale = 1 + square / runs
  return {
    low: Math.max(0, (center - spread) / scale),
    high: Math.min(1, (center + spread) / scale),
  }
}

const percent = (share: number) => `${(share * 100).toFixed(1)}%`

const thousands = (value: number) => Math.round(value).toLocaleString('en-US')

export function machineMayHaveBeenBusy(result: Result): boolean {
  if (!result.timedOut || !(result.seconds > 0)) return false
  const waited = result.apiSeconds ?? result.modelWaitSeconds
  return waited !== undefined && waited / result.seconds < BUSY_MODEL_SHARE
}

function outcomeOf(result: Result): string {
  if (machineMayHaveBeenBusy(result)) return BUSY_TIMEOUT
  return (
    result.outcome ??
    (result.timedOut ? 'timeout' : result.passed ? 'passed' : 'failed')
  )
}

const countsAsPass = (result: Result) => result.passed && !result.timedOut

const cell = (text: string) =>
  text.replace(/\s+/g, ' ').replaceAll('|', '\\|').slice(0, MAX_CELL_CHARS)

function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function countOutcomes(results: Result[]): string {
  const counts = new Map<string, number>()
  for (const result of results)
    counts.set(outcomeOf(result), (counts.get(outcomeOf(result)) ?? 0) + 1)
  return [...counts].map(([name, count]) => `${name} ${count}`).join(', ')
}

function tokenText(results: Result[]): string {
  const unknown = results.filter(
    result => !(result.tokensKnown ?? result.outputTokens > 0),
  ).length
  const sum = (pick: (result: Result) => number) =>
    results.reduce((value, result) => value + pick(result), 0)
  const cached = sum(result => result.cachedTokens ?? 0)
  const input = results.every(result => result.inputTokens !== undefined)
    ? `${sum(result => result.inputTokens ?? 0)} in${cached ? ` (${cached} cached)` : ''}`
    : 'input unknown'
  return `${input}, ${sum(result => result.outputTokens)} out${unknown ? ` (totals unknown for ${unknown} runs)` : ''}`
}

export type ArmSummary = {
  label: string
  agents: string
  runs: number
  passed: number
  low: number
  high: number
  inputTokensPerPass?: number
  outputTokensPerPass?: number
  minutesPerPass?: number
}

export function summarizeArm(run: RunFile): ArmSummary {
  const { results } = run
  const passed = results.filter(countsAsPass).length
  const sum = (pick: (result: Result) => number) =>
    results.reduce((value, result) => value + pick(result), 0)
  const usedAgents = results.filter(result => result.agentCalls).length
  return {
    label: run.label,
    agents: run.runSettings?.agents
      ? `${run.runSettings.agents}${usedAgents ? `, used in ${usedAgents} of ${results.length} runs` : ''}`
      : 'not recorded',
    runs: results.length,
    passed,
    ...wilsonRange(passed, results.length),
    ...(passed
      ? {
          inputTokensPerPass: sum(result => result.inputTokens ?? 0) / passed,
          outputTokensPerPass: sum(result => result.outputTokens) / passed,
          minutesPerPass: sum(result => result.seconds) / 60 / passed,
        }
      : {}),
  }
}

function costCells(summary: ArmSummary): string[] {
  if (summary.minutesPerPass === undefined) return ['no passes', 'no passes']
  return [
    `${thousands(summary.inputTokensPerPass ?? 0)} in, ${thousands(summary.outputTokensPerPass ?? 0)} out`,
    summary.minutesPerPass.toFixed(1),
  ]
}

export function summaryTable(runs: RunFile[]): string {
  const rows = runs
    .map(summarizeArm)
    .map(summary =>
      [
        summary.label,
        summary.agents,
        summary.runs,
        summary.passed,
        summary.runs ? percent(summary.passed / summary.runs) : 'unknown',
        `${percent(summary.low)} to ${percent(summary.high)}`,
        ...costCells(summary),
      ].join(' | '),
    )
  return [
    '| Arm | Helper agents | Runs | Passes | Pass rate | 95% range | Tokens per pass | Minutes per pass |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(row => `| ${row} |`),
  ].join('\n')
}

function settingsLine(run: RunFile): string[] {
  if (!run.runSettings) return []
  const { cleanHome, env, buildHash } = run.runSettings
  return [
    `Settings: helper agents ${summarizeArm(run).agents}; clean home ${cleanHome ?? 'off'}; switches ${env || 'none'}; ${buildHash ? `frozen build ${buildHash}` : 'build not frozen'}`,
    '',
  ]
}

function taskRows(results: Result[]): string[] {
  return [...Map.groupBy(results, result => result.id)].map(([id, runs]) => {
    const seconds = runs.reduce((sum, result) => sum + result.seconds, 0)
    return `| ${id} | ${runs.filter(countsAsPass).length}/${runs.length} | ${duration(Math.round(seconds / runs.length))} |`
  })
}

function failureRows(results: Result[]): string[] {
  return results
    .filter(result => !countsAsPass(result))
    .map(
      result =>
        `| ${result.id} | ${result.run} | ${outcomeOf(result)} | ${cell(result.reason) || 'no reason was saved'} |`,
    )
}

export function reportRun(run: RunFile): string {
  const { results } = run
  const passed = results.filter(countsAsPass).length
  const { low, high } = wilsonRange(passed, results.length)
  const seconds = results.reduce((sum, result) => sum + result.seconds, 0)
  const notStarted = results.filter(
    result => result.outcome === 'not started',
  ).length
  const missing = run.total - results.length
  const failures = failureRows(results)
  const busy = results.filter(machineMayHaveBeenBusy).length
  const [tokensPerPass, minutesPerPass] = costCells(summarizeArm(run))
  return [
    `# ${run.model ?? 'unknown model'} (${run.label})`,
    '',
    ...(missing > 0
      ? [
          `NOT COMPLETE: ${results.length} of ${run.total} runs are finished. Go on with --resume.`,
          '',
        ]
      : []),
    ...(notStarted > 0
      ? [
          `WARNING: ${notStarted} runs could not start and count as failed. Check the settings and the server.`,
          '',
        ]
      : []),
    ...(busy > 0
      ? [
          `WARNING: ${busy} runs timed out while ccz spent less than half of the time waiting for the model. The machine may have been busy, run them again.`,
          '',
        ]
      : []),
    ...settingsLine(run),
    '| Runs | Passes | Pass rate | 95% range | Tokens | Time | Tokens per pass | Minutes per pass |',
    '|---|---|---|---|---|---|---|---|',
    `| ${results.length} | ${passed} | ${results.length ? percent(passed / results.length) : 'unknown'} | ${percent(low)} to ${percent(high)} | ${tokenText(results)} | ${duration(seconds)} | ${tokensPerPass} | ${minutesPerPass} |`,
    '',
    `Results: ${countOutcomes(results) || 'none'}`,
    '',
    '| Task | Passes | Average time |',
    '|---|---|---|',
    ...taskRows(results),
    ...(failures.length
      ? [
          '',
          '| Failed task | Run | Result | Reason |',
          '|---|---|---|---|',
          ...failures,
        ]
      : []),
  ].join('\n')
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (files.length === 0) {
    console.error('Use: bun evals/report.ts <result.json> [...]')
    process.exit(1)
  }
  console.log(files.map(file => reportRun(readRunFile(file))).join('\n\n'))
}
