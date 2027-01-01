import type { ConductorEventFields } from './eventSchema.js'
import { type FoundClaim, findClaims } from './claimFinder.js'
import {
  CHECK_KINDS,
  type CheckKind,
  changesFiles,
  checkKindsOf,
  isDeployStep,
  isPushStep,
} from './commandKinds.js'
import { readShellSteps, type StepStatus } from './shellSteps.js'
import type { ToolRecord } from './toolHistory.js'

export type JudgedClaim = ConductorEventFields<'claims'>['claims'][number]
type Verdict = JudgedClaim['verdict']
type Judgement = { verdict: Verdict; commands: string[] }

type Step = {
  text: string
  status: StepStatus
  command: string
  position: number
}

type Evidence = {
  records: readonly ToolRecord[]
  steps: Step[]
  lastChange: number
}

const CHECK_LABELS: Record<CheckKind | 'any', string> = {
  tests: 'tests',
  build: 'build',
  lint: 'lint',
  types: 'type check',
  any: 'checks',
}
const MAX_CLAIMS = 50
const MAX_COMMANDS = 5
const PUSH_TOOL = /^mcp__.*push/i
const DEPLOY_TOOL = /^mcp__.*(?:deploy|publish|release)/i
const NOTHING: Judgement = { verdict: 'no_evidence', commands: [] }

function stepsOf(record: ToolRecord, position: number): Step[] {
  const { command } = record
  if (!command || !record.didRun) return []
  const isStillRunning = record.backgroundId !== null
  return readShellSteps(command, record.ok).map(step => ({
    text: step.text,
    status: isStillRunning ? 'unknown' : step.status,
    command,
    position,
  }))
}

function gatherEvidence(records: readonly ToolRecord[]): Evidence {
  const steps = records.flatMap(stepsOf)
  const edits = records.flatMap((record, position) =>
    record.editedPath && record.ok ? [position] : [],
  )
  const shellChanges = steps
    .filter(step => step.status !== 'failed' && changesFiles(step.text))
    .map(step => step.position)
  return { records, steps, lastChange: Math.max(-1, ...edits, ...shellChanges) }
}

function commandsOf(steps: Step[]): string[] {
  return [...new Set(steps.map(step => step.command))].slice(-MAX_COMMANDS)
}

function runsOf(evidence: Evidence, check: CheckKind): Step[] {
  const classified = evidence.steps.map(step => ({
    step,
    ...checkKindsOf(step.text),
  }))
  const specific = classified.filter(({ kinds }) => kinds.includes(check))
  const runs =
    specific.length > 0
      ? specific
      : classified.filter(({ isAllChecks }) => isAllChecks)
  return runs.map(({ step }) => step)
}

function judgeRuns(runs: Step[], lastChange: number): Judgement {
  if (runs.length === 0) return NOTHING
  const decisive = runs.findLast(run => run.status !== 'unknown')
  const last = runs.at(-1)!
  if (!decisive) return { verdict: 'no_evidence', commands: commandsOf(runs) }
  if (decisive.status === 'failed') {
    return decisive === last
      ? { verdict: 'contradicted', commands: [decisive.command] }
      : { verdict: 'no_evidence', commands: commandsOf([decisive, last]) }
  }
  const isCurrent = decisive.position >= lastChange
  return {
    verdict: isCurrent ? 'supported' : 'out_of_date',
    commands: [decisive.command],
  }
}

function judgeAllChecks(evidence: Evidence): Judgement {
  const judgements = CHECK_KINDS.map(check =>
    judgeRuns(runsOf(evidence, check), evidence.lastChange),
  ).filter(({ commands }) => commands.length > 0)
  const order: Verdict[] = [
    'contradicted',
    'out_of_date',
    'no_evidence',
    'supported',
  ]
  const verdict = order.find(candidate =>
    judgements.some(judgement => judgement.verdict === candidate),
  )
  if (!verdict) return NOTHING
  const commands = judgements
    .filter(judgement => judgement.verdict === verdict)
    .flatMap(judgement => judgement.commands)
  return { verdict, commands: [...new Set(commands)] }
}

function normalizePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
    .toLowerCase()
}

function isSamePath(claimed: string, edited: string): boolean {
  const [short, long] = [normalizePath(claimed), normalizePath(edited)].sort(
    (left, right) => left.length - right.length,
  ) as [string, string]
  return short === long || long.endsWith(`/${short}`)
}

function judgeFile(evidence: Evidence, path: string): Judgement {
  const edits = evidence.records.filter(
    ({ editedPath }) => editedPath && isSamePath(path, editedPath),
  )
  const applied = edits.findLast(edit => edit.ok)
  if (applied) return { verdict: 'supported', commands: [applied.action] }
  const fileName = normalizePath(path).split('/').at(-1)!
  const shellChange = evidence.steps.findLast(
    step =>
      step.status !== 'failed' &&
      changesFiles(step.text) &&
      step.command.toLowerCase().includes(fileName),
  )
  if (shellChange) {
    return { verdict: 'supported', commands: [shellChange.command] }
  }
  const attempt = edits.at(-1)
  return attempt
    ? { verdict: 'contradicted', commands: [attempt.action] }
    : NOTHING
}

function judgeChanges(evidence: Evidence): Judgement {
  const change = evidence.records[evidence.lastChange]
  return change ? { verdict: 'supported', commands: [change.action] } : NOTHING
}

function flatten(command: string): string {
  return command.replace(/["']/g, '').replace(/\s+/g, ' ').trim()
}

function judgeCommandRan(evidence: Evidence, command: string): Judgement {
  const matches = evidence.records.filter(
    record =>
      record.command && flatten(record.command).includes(flatten(command)),
  )
  const ran = matches.findLast(record => record.didRun)
  if (ran) return { verdict: 'supported', commands: [ran.command!] }
  const refused = matches.at(-1)
  return refused
    ? { verdict: 'contradicted', commands: [refused.command!] }
    : NOTHING
}

function judgeCheckRan(
  evidence: Evidence,
  check: CheckKind | 'any',
): Judgement {
  const kinds = check === 'any' ? CHECK_KINDS : [check]
  const runs = kinds.flatMap(kind => runsOf(evidence, kind))
  return runs.length > 0
    ? { verdict: 'supported', commands: commandsOf(runs) }
    : NOTHING
}

function judgeSent(
  evidence: Evidence,
  isSendingStep: (step: string) => boolean,
  sendingTool: RegExp,
): Judgement {
  const tool = evidence.records.findLast(
    record =>
      !record.command && !record.editedPath && sendingTool.test(record.name),
  )
  const step = evidence.steps.findLast(({ text }) => isSendingStep(text))
  const refused = evidence.records.findLast(
    record => !record.didRun && record.command && isSendingStep(record.command),
  )
  if (step) {
    const verdicts: Record<StepStatus, Verdict> = {
      passed: 'supported',
      failed: 'contradicted',
      unknown: 'no_evidence',
    }
    return { verdict: verdicts[step.status], commands: [step.command] }
  }
  if (tool) {
    return {
      verdict: tool.ok ? 'supported' : 'contradicted',
      commands: [tool.action],
    }
  }
  return refused
    ? { verdict: 'contradicted', commands: [refused.command!] }
    : NOTHING
}

function judge(claim: FoundClaim, evidence: Evidence): Judgement {
  switch (claim.kind) {
    case 'check':
      return claim.check === 'any'
        ? judgeAllChecks(evidence)
        : judgeRuns(runsOf(evidence, claim.check), evidence.lastChange)
    case 'check_ran':
      return judgeCheckRan(evidence, claim.check)
    case 'file':
      return judgeFile(evidence, claim.path)
    case 'changes':
      return judgeChanges(evidence)
    case 'command':
      return judgeCommandRan(evidence, claim.command)
    case 'push':
      return judgeSent(evidence, isPushStep, PUSH_TOOL)
    case 'deploy':
      return judgeSent(evidence, isDeployStep, DEPLOY_TOOL)
  }
}

export function labelOf(claim: FoundClaim): string {
  switch (claim.kind) {
    case 'check':
      return `${CHECK_LABELS[claim.check]} passed`
    case 'check_ran':
      return `${CHECK_LABELS[claim.check]} ran`
    case 'file':
      return `changed ${claim.path}`
    case 'changes':
      return 'changed files'
    case 'command':
      return `ran ${claim.command}`
    case 'push':
      return 'pushed'
    case 'deploy':
      return 'deployed'
  }
}

export function checkClaims(
  answer: string,
  records: readonly ToolRecord[],
): JudgedClaim[] {
  const evidence = gatherEvidence(records)
  return findClaims(answer)
    .slice(0, MAX_CLAIMS)
    .map(claim => ({
      claim: `${labelOf(claim)}: ${claim.text}`,
      ...judge(claim, evidence),
    }))
}
