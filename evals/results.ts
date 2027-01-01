import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export type Outcome =
  | 'passed'
  | 'wrong answer'
  | 'timeout'
  | 'crash'
  | 'model error'
  | 'empty answer'
  | 'not started'
  | 'runner error'

export type Result = {
  id: string
  run: number
  passed: boolean
  seconds: number
  turns: number
  requests?: number
  inputTokens?: number
  cachedTokens?: number
  outputTokens: number
  tokensKnown?: boolean
  apiSeconds?: number
  modelWaitSeconds?: number
  cpuBusyAtStart?: number
  agentCalls?: number
  timedOut: boolean
  outcome?: Outcome
  checkPassed?: boolean
  model?: string
  reason: string
}

export type RunSettings = {
  ccz: string
  cczHash: string
  settings: string
  settingsHash: string
  model: string
  effort: string
  minutes: string
  notes: string
  notesHash: string
  tasksHash: string
  agents: string
  cleanHome: string
  env: string
  buildHash: string
}

const SETTINGS_OF_OLDER_RUNNERS: Partial<RunSettings> = {
  agents: 'on',
  cleanHome: 'off',
  env: '',
  buildHash: '',
}

export type RunFile = {
  label: string
  model?: string
  complete?: boolean
  runSettings?: RunSettings
  passed: number
  total: number
  seconds: number
  turns: number
  requests?: number
  inputTokens?: number
  cachedTokens?: number
  outputTokens: number
  results: Result[]
}

export function readRunFile(path: string): RunFile {
  const content = JSON.parse(readFileSync(path, 'utf8')) as RunFile
  if (!Array.isArray(content.results))
    throw new Error(`${path} is not a result file`)
  return content
}

export function buildRunFile(
  label: string,
  runSettings: RunSettings,
  results: Result[],
  total: number,
): RunFile {
  const sum = (pick: (result: Result) => number) =>
    results.reduce((value, result) => value + pick(result), 0)
  return {
    label,
    model: runSettings.model || results.find(result => result.model)?.model,
    complete: results.length === total,
    runSettings,
    passed: results.filter(result => result.passed).length,
    total,
    seconds: sum(result => result.seconds),
    turns: sum(result => result.turns),
    requests: sum(result => result.requests ?? 0),
    inputTokens: sum(result => result.inputTokens ?? 0),
    cachedTokens: sum(result => result.cachedTokens ?? 0),
    outputTokens: sum(result => result.outputTokens),
    results,
  }
}

export function saveRunFile(path: string, content: RunFile): void {
  const temporary = `${path}.tmp`
  writeFileSync(temporary, `${JSON.stringify(content, null, 2)}\n`)
  renameSync(temporary, path)
}

export function keepPreviousRunFile(path: string): void {
  if (existsSync(path))
    renameSync(path, path.replace(/\.json$/, '.previous.json'))
}

export function changedSettings(
  before: RunSettings | undefined,
  now: RunSettings,
): string[] {
  if (!before) return ['a result file from an older runner']
  return (Object.keys(now) as (keyof RunSettings)[]).filter(
    name => (before[name] ?? SETTINGS_OF_OLDER_RUNNERS[name]) !== now[name],
  )
}

export function remainingAttempts<Attempt extends { id: string; run: number }>(
  planned: Attempt[],
  finished: { id: string; run: number }[],
): Attempt[] {
  const done = new Set(finished.map(({ id, run }) => `${id} ${run}`))
  return planned.filter(({ id, run }) => !done.has(`${id} ${run}`))
}
