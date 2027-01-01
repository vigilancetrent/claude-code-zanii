import type { Message } from '../types/message.js'
import { isEnvTruthy } from '../utils/envUtils.js'
import { isLeanMode } from '../utils/model/leanMode.js'
import {
  COMPLETION_CHECK_NAMES,
  type CompletionCheckName,
  currentModelProfile,
} from '../utils/model/modelProfile.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import type { TurnRecord } from '../utils/turnRecord.js'

export type CompletionSwitches = {
  evidence: boolean
  intentNudge: boolean
  finalCheck: boolean
}

export type CompletionReminder = {
  event: 'evidence_check' | 'intent_nudge' | 'final_check'
  text: string
}

export type CompletionGuards = {
  evidenceReminder(turnMessages: Message[]): string | undefined
  intentNudgeReminder(reply: Message[]): string | undefined
  finalCheckReminder(reply: Message[], request: string): string | undefined
}

export type TurnEnd = {
  reply: Message[]
  turnMessages: Message[]
  request: string
  isMainAgent: boolean
  cancelled: boolean
}

export const INTENT_NUDGE_REMINDER =
  'Your last reply said you would do something next, but it made no tool call. If work is left, make the tool call now. If the work is finished, give your final answer without announcing more work.'

const ACTION_ANNOUNCEMENT =
  /\b(?:I will now|I['’]ll now|I am going to|I['’]m going to|let me|now,? I will|now,? I['’]ll|next,? I will|next,? I['’]ll)\s+(\w+)/i
const VERBS_THAT_NEED_NO_TOOL = new Set([
  'know',
  'summarise',
  'summarize',
  'recap',
  'explain',
  'wait',
  'stop',
  'leave',
  'be',
])
const SENTENCE_BREAK = /(?<=[.!?:;])\s+|\n+/
const TRAILING_MARKUP = /[\s*_`)"']+$/

export function withProfileChecks(
  switches: CompletionSwitches,
  settings: Partial<CompletionSwitches> | undefined,
  chosen: readonly CompletionCheckName[] = [],
): CompletionSwitches {
  const merged = { ...switches }
  for (const name of COMPLETION_CHECK_NAMES)
    merged[name] =
      switches[name] || (settings?.[name] !== false && chosen.includes(name))
  return merged
}

export function readCompletionSwitches(): CompletionSwitches {
  const settings = getSettings_DEPRECATED()?.completionChecks
  return withProfileChecks(readOwnSwitches(settings), settings, [
    ...(currentModelProfile()?.chosen.completionChecks ?? []),
  ])
}

function readOwnSwitches(
  settings: Partial<CompletionSwitches> | undefined,
): CompletionSwitches {
  return {
    evidence:
      settings?.evidence === true ||
      isEnvTruthy(process.env.CCZ_MAIN_EVIDENCE_CHECK),
    intentNudge:
      settings?.intentNudge === true ||
      isEnvTruthy(process.env.CCZ_INTENT_NUDGE),
    finalCheck:
      isLeanMode() ||
      settings?.finalCheck === true ||
      isEnvTruthy(process.env.CCZ_FINAL_CHECK),
  }
}

export function evidenceReminderFor(
  record: TurnRecord | null,
): string | undefined {
  if (!record || record.fileCount === 0 || !record.lastCheck) return undefined
  const { command, outcome } = record.lastCheck
  if (record.verdict === 'failed')
    return `Before you finish: you changed files, and the last check command you ran failed: \`${command}\`. Fix the cause and run it again. If it cannot pass, say plainly what still fails and why. Do not report success.`
  if (record.verdict === 'unchecked' && outcome === 'passed')
    return `Before you finish: you changed files after the last check command you ran (\`${command}\`), so your last edits were not checked. Run the check again. If it fails, fix the cause or say plainly what still fails.`
  return undefined
}

export function announcesAction(replyText: string): boolean {
  const text = replyText.replace(TRAILING_MARKUP, '')
  if (!text || text.endsWith('?')) return false
  const lastSentence = text.split(SENTENCE_BREAK).at(-1) ?? ''
  const verb = ACTION_ANNOUNCEMENT.exec(lastSentence)?.[1]?.toLowerCase()
  return verb !== undefined && !VERBS_THAT_NEED_NO_TOOL.has(verb)
}

export function completionReminder(
  guards: CompletionGuards,
  turnEnd: TurnEnd,
  switches: CompletionSwitches = readCompletionSwitches(),
): CompletionReminder | undefined {
  if (turnEnd.cancelled) return undefined
  const evidence =
    switches.evidence && turnEnd.isMainAgent
      ? guards.evidenceReminder(turnEnd.turnMessages)
      : undefined
  if (evidence) return { event: 'evidence_check', text: evidence }
  const intentNudge = switches.intentNudge
    ? guards.intentNudgeReminder(turnEnd.reply)
    : undefined
  if (intentNudge) return { event: 'intent_nudge', text: intentNudge }
  const finalCheck = switches.finalCheck
    ? guards.finalCheckReminder(turnEnd.reply, turnEnd.request)
    : undefined
  return finalCheck ? { event: 'final_check', text: finalCheck } : undefined
}
