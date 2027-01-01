import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareRuns } from './compare'
import { summaryTable } from './report'
import { readRunFile } from './results'

const DEFAULT_OUT = 'evals/results'
const LABEL_FORM = /^[\w.-]+$/
const ENV_NAME_FORM = /^[A-Za-z_][A-Za-z0-9_]*$/
const SHARED_OPTIONS = [
  'level',
  'only',
  'split',
  'repeat',
  'minutes',
  'parallel',
  'model',
  'effort',
  'notes',
] as const

type SharedOption = (typeof SHARED_OPTIONS)[number]

export type PlanArm = {
  label: string
  settings?: string
  env?: Record<string, string>
  agents?: 'on' | 'off'
  cleanHome?: boolean
  build?: string
}

export type Plan = Partial<Record<SharedOption, string | number>> & {
  out?: string
  arms: PlanArm[]
}

function checkArm(arm: PlanArm, place: number): void {
  if (typeof arm !== 'object' || arm === null)
    throw new Error(`Arm ${place + 1} of the plan is not an object`)
  if (typeof arm.label !== 'string' || !LABEL_FORM.test(arm.label))
    throw new Error(
      `Arm ${place + 1} needs a label of letters, digits, dot, dash and underscore`,
    )
  if (arm.agents !== undefined && arm.agents !== 'on' && arm.agents !== 'off')
    throw new Error(`Arm ${arm.label}: agents must be "on" or "off"`)
  for (const [name, value] of Object.entries(arm.env ?? {}))
    if (!ENV_NAME_FORM.test(name) || typeof value !== 'string')
      throw new Error(
        `Arm ${arm.label}: env ${name} must be a variable name with a text value`,
      )
}

export function checkPlan(content: unknown): Plan {
  const plan = content as Plan
  if (typeof plan !== 'object' || plan === null || !Array.isArray(plan.arms))
    throw new Error('A plan file needs a list "arms"')
  if (plan.arms.length === 0) throw new Error('The plan has no arms')
  plan.arms.forEach(checkArm)
  const labels = plan.arms.map(arm => arm.label)
  if (new Set(labels).size !== labels.length)
    throw new Error('Two arms of the plan have the same label')
  return plan
}

export function readPlan(path: string): Plan {
  return checkPlan(JSON.parse(readFileSync(path, 'utf8')))
}

export function armArgs(plan: Plan, arm: PlanArm): string[] {
  const shared = SHARED_OPTIONS.flatMap(name =>
    plan[name] === undefined ? [] : [`--${name}`, String(plan[name])],
  )
  return [
    ...shared,
    ...['--label', arm.label, '--out', plan.out ?? DEFAULT_OUT, '--resume'],
    ...(arm.settings ? ['--settings', arm.settings] : []),
    ...(arm.build ? ['--ccz', arm.build] : []),
    ...['--agents', arm.agents ?? 'on'],
    ...(arm.cleanHome ? ['--clean-home'] : []),
    ...Object.entries(arm.env ?? {}).flatMap(([name, value]) => [
      '--env',
      `${name}=${value}`,
    ]),
  ]
}

export function runPlan(
  plan: Plan,
  runArm: (args: string[]) => number,
  print: (text: string) => void = console.log,
): number {
  const failed: string[] = []
  for (const arm of plan.arms) {
    print(`\n=== Arm ${arm.label} ===`)
    if (runArm(armArgs(plan, arm)) !== 0) failed.push(arm.label)
  }
  const files = plan.arms
    .map(arm => join(plan.out ?? DEFAULT_OUT, `${arm.label}.json`))
    .filter(existsSync)
  const runs = files.map(readRunFile)
  if (runs.length) print(`\n${summaryTable(runs)}\n\n${compareRuns(runs)}`)
  if (failed.length) print(`\nThese arms did not finish: ${failed.join(', ')}`)
  return failed.length ? 1 : 0
}
