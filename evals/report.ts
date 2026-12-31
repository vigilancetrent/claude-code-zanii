import { readRunFile, type Result, type RunFile } from './results'

const Z_95_PERCENT = 1.959964
const MAX_CELL_CHARS = 200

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

const outcomeOf = (result: Result) =>
  result.outcome ??
  (result.timedOut ? 'timeout' : result.passed ? 'passed' : 'failed')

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
  const known = results.filter(
    result => result.tokensKnown ?? result.outputTokens > 0,
  )
  const sum = (pick: (result: Result) => number) =>
    known.reduce((value, result) => value + pick(result), 0)
  const unknown = results.length - known.length
  const input = known.every(result => result.inputTokens !== undefined)
    ? `${sum(result => result.inputTokens ?? 0)} in`
    : 'input unknown'
  return `${input}, ${sum(result => result.outputTokens)} out${unknown ? ` (unknown for ${unknown} runs)` : ''}`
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
    '| Runs | Passes | Pass rate | 95% range | Tokens | Time |',
    '|---|---|---|---|---|---|',
    `| ${results.length} | ${passed} | ${results.length ? percent(passed / results.length) : 'unknown'} | ${percent(low)} to ${percent(high)} | ${tokenText(results)} | ${duration(seconds)} |`,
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
