import { readFile } from 'node:fs/promises'

type Result = {
  id: string
  passed: boolean
  timedOut?: boolean
  seconds: number
  outputTokens: number
}
type Run = { label: string; results: Result[] }
type Cell = { passed: number; runs: number; seconds: number }

const median = (numbers: number[]) =>
  [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)] ?? 0

function cellFor(run: Run, id: string): Cell | undefined {
  const results = run.results.filter(result => result.id === id)
  return results.length
    ? {
        passed: results.filter(result => result.passed && !result.timedOut)
          .length,
        runs: results.length,
        seconds: median(results.map(result => result.seconds)),
      }
    : undefined
}

export function compareRuns(runs: Run[]): string {
  const ids = [
    ...new Set(runs.flatMap(run => run.results.map(result => result.id))),
  ]
  const shared = ids.filter(id => runs.every(run => cellFor(run, id)))
  const lines = shared.map(id => {
    const cells = runs.map(run => cellFor(run, id)!)
    return `| ${id} | ${cells.map(cell => `${cell.passed}/${cell.runs}, ${cell.seconds}s`).join(' | ')} |`
  })
  const totals = runs.map(run => {
    const cells = shared.map(id => cellFor(run, id)!)
    const passed = cells.reduce((sum, cell) => sum + cell.passed, 0)
    const count = cells.reduce((sum, cell) => sum + cell.runs, 0)
    const seconds = cells.reduce((sum, cell) => sum + cell.seconds, 0)
    return `**${passed}/${count}, ${seconds}s**`
  })
  return [
    `| Task | ${runs.map(run => run.label).join(' | ')} |`,
    `|---|${runs.map(() => '---').join('|')}|`,
    ...lines,
    `| **All ${shared.length} shared tasks** | ${totals.join(' | ')} |`,
  ].join('\n')
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (files.length < 2) {
    console.error('Use: bun evals/compare.ts <result.json> <result.json> [...]')
    process.exit(1)
  }
  const runs = await Promise.all(
    files.map(async file => JSON.parse(await readFile(file, 'utf8')) as Run),
  )
  console.log(compareRuns(runs))
}
