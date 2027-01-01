import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { compareRuns } from './compare'
import { freezeBuild } from './freeze'
import { readPlan, runPlan } from './plan'
import { reportRun, summaryTable } from './report'
import { readRunFile } from './results'

const USAGE = `Use: bun run evals <command>

  run [options]              Run the benchmark, the options of evals/run.ts
  raw [options]              Ask a model without ccz, the options of evals/raw.ts
  report <file> [...]        Print the report of result files
  compare <file> <file> ...  Compare result files arm by arm and task by task
  plan <file>                Run the arms of a plan file one after another, then compare them
  freeze <label> [folder]    Copy the build to .eval-builds/<label>/dist so a rebuild cannot change an arm`

function runScript(name: string, args: string[]): number {
  const child = spawnSync('bun', [join(import.meta.dir, name), ...args], {
    stdio: 'inherit',
  })
  return child.status ?? 1
}

function needFiles(files: string[], least: number): void {
  if (files.length >= least) return
  console.error(USAGE)
  process.exit(1)
}

function main(): number {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'run') return runScript('run.ts', args)
  if (command === 'raw') return runScript('raw.ts', args)
  if (command === 'report') {
    needFiles(args, 1)
    console.log(args.map(file => reportRun(readRunFile(file))).join('\n\n'))
    return 0
  }
  if (command === 'compare') {
    needFiles(args, 2)
    const runs = args.map(readRunFile)
    console.log(`${summaryTable(runs)}\n\n${compareRuns(runs)}`)
    return 0
  }
  if (command === 'plan') {
    needFiles(args, 1)
    return runPlan(readPlan(args[0]!), armArgs => runScript('run.ts', armArgs))
  }
  if (command === 'freeze') {
    needFiles(args, 1)
    const { cli, record } = freezeBuild(args[0]!, args[1])
    console.log(`Frozen ${record.source} as ${cli} (hash ${record.hash})`)
    return 0
  }
  console.error(USAGE)
  return command ? 1 : 0
}

try {
  process.exit(main())
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
