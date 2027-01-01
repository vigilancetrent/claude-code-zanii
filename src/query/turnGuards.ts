import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import { createHash } from 'crypto'
import type { ToolUseContext } from '../Tool.js'
import { findToolByName } from '../Tool.js'
import { getSessionId } from '../bootstrap/state.js'
import type { Message } from '../types/message.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import { getTaskListId, isTodoV2Enabled, listTasks } from '../utils/tasks.js'
import { buildTurnRecord, messagesOfLastTurn } from '../utils/turnRecord.js'
import {
  announcesAction,
  evidenceReminderFor,
  INTENT_NUDGE_REMINDER,
} from './completionChecks.js'

export const REPEAT_WARN_AT = 3
export const REPEAT_LAST_CHANCE_AT = 5
export const REPEAT_STOP_AT = 6
export const MAX_OPEN_TASK_REMINDERS = 2
const MAX_LISTED_TASKS = 10
const LONG_JOB_ROUNDS = 30
const LONG_JOB_INTERVAL = 40
const FINAL_CHECK_ROUNDS = 12
const MAX_LOST_CALL_RETRIES = 2
const MAX_REQUEST_CHARS = 3000
const STALLED_TOOL_LIMIT = 3
const FAILURE_THE_MODEL_CANNOT_FIX =
  /\b(?:401|403|429)\b|unauthori[sz]ed|forbidden|invalid api key|not authenticated|authentication (?:failed|required)|rate limit|too many requests|quota|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|could not resolve host|connection (?:refused|timed out)/i

const WAITING_TOOLS = new Set(['Sleep', 'TaskOutput', 'Monitor', 'BashOutput'])
const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite'])
const TOOLS_THAT_CAN_END_A_TURN = new Set([
  'StructuredOutput',
  'SendUserMessage',
  'Brief',
  'SendMessage',
  'ExitPlanMode',
  'AskUserQuestion',
])
const EXTRA_TOOL_DID_NOT_RUN = '{"result":null,'
const DURATION = /\d+(?:\.\d+)?\s?(?:ms|µs|ns|s)\b/g

type ContentBlock = {
  type: string
  text?: string
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}

export type ToolCall = { id: string; name: string; input: unknown }
export type FinishedCall = ToolCall & {
  result: string
  madeProgress: boolean
  failed?: boolean
}

export type RepeatVerdict = {
  action: 'none' | 'warn' | 'last_chance' | 'stop'
  kind?: 'same_result' | 'same_failure'
  toolName: string
  count: number
}

export type TurnGuards = {
  stalledToolReminder(calls: FinishedCall[]): string | undefined
  recordCalls(calls: FinishedCall[]): RepeatVerdict
  emptyReplyReminder(reply: Message[]): string | undefined
  longJobReminder(request: string): string | undefined
  finalCheckReminder(reply: Message[], request: string): string | undefined
  evidenceReminder(turnMessages: Message[]): string | undefined
  intentNudgeReminder(reply: Message[]): string | undefined
  openTaskReminder(reply: Message[], openTasks: string[]): string | undefined
  usedTaskList(): boolean
}

function blocksOf(message: Message): ContentBlock[] {
  const content = message.message?.content
  return Array.isArray(content) ? (content as ContentBlock[]) : []
}

function replyText(reply: Message[]): string {
  return reply
    .flatMap(message =>
      typeof message.message?.content === 'string'
        ? [message.message.content]
        : blocksOf(message).map(block => block.text ?? ''),
    )
    .join('')
    .trim()
}

function lostToolCall(reply: Message[]): boolean {
  const last = reply.at(-1)
  const stopReason = (last?.message as { stop_reason?: string } | undefined)
    ?.stop_reason
  const hasCall = reply
    .flatMap(blocksOf)
    .some(block => block.type === 'tool_use')
  return stopReason === 'tool_use' && !hasCall
}

export function findRequest(messages: Message[]): string {
  const request = messages.findLast(
    message =>
      message.type === 'user' &&
      !message.isMeta &&
      !message.isCompactSummary &&
      !blocksOf(message).some(block => block.type === 'tool_result'),
  )
  const text = request ? replyText([request]) : ''
  return text.length > MAX_REQUEST_CHARS
    ? `${text.slice(0, MAX_REQUEST_CHARS)}...`
    : text
}

function callKey(call: FinishedCall): string {
  return createHash('sha1')
    .update(
      JSON.stringify([
        call.name,
        call.input,
        call.result.replace(DURATION, ''),
      ]),
    )
    .digest('hex')
}

function failedCallKey(call: ToolCall): string {
  return createHash('sha1')
    .update(JSON.stringify([call.name, call.input]))
    .digest('hex')
}

function stalledToolKey(call: ToolCall): string {
  const command = (call.input as { command?: unknown } | undefined)?.command
  return typeof command === 'string'
    ? `${call.name} (${command.trim().split(/\s+/)[0]})`
    : call.name
}

function repeatAction(count: number): RepeatVerdict['action'] {
  if (count >= REPEAT_STOP_AT) return 'stop'
  if (count >= REPEAT_LAST_CHANCE_AT) return 'last_chance'
  return count >= REPEAT_WARN_AT ? 'warn' : 'none'
}

export function createTurnGuards(): TurnGuards {
  const repeats = new Map<string, number>()
  let failuresInARow = new Map<string, number>()
  const outsideFailures = new Map<string, number>()
  let lastTools: string[] = []
  let taskListUsed = false
  let retriedEmptyReply = false
  let lostCallRetries = 0
  let rounds = 0
  let checkedAtEnd = false
  let remindedOfEvidence = false
  let nudgedAnnouncedIntent = false
  let taskReminders = 0
  let calledToolsSinceReminder = true

  function recordCalls(calls: FinishedCall[]): RepeatVerdict {
    lastTools = calls.map(call => call.name)
    rounds++
    calledToolsSinceReminder ||= calls.length > 0
    taskListUsed ||= lastTools.some(name => TASK_TOOLS.has(name))

    const unique = new Map(
      calls
        .filter(call => !WAITING_TOOLS.has(call.name))
        .map(call => [callKey(call), call]),
    )
    const foundNewProgress = [...unique].some(
      ([key, call]) => call.madeProgress && !repeats.has(key),
    )
    if (foundNewProgress) repeats.clear()

    let verdict: RepeatVerdict = { action: 'none', toolName: '', count: 0 }
    for (const [key, call] of unique) {
      const count = (repeats.get(key) ?? 0) + 1
      repeats.set(key, count)
      if (count > verdict.count)
        verdict = { action: repeatAction(count), toolName: call.name, count }
    }
    const failure = recordFailures([...unique.values()])
    return failure.count > verdict.count ? failure : verdict
  }

  function recordFailures(calls: FinishedCall[]): RepeatVerdict {
    let verdict: RepeatVerdict = { action: 'none', toolName: '', count: 0 }
    if (calls.length === 0) return verdict
    const madeProgress = calls.some(call => call.madeProgress)
    const earlier = madeProgress ? new Map<string, number>() : failuresInARow
    failuresInARow = new Map()
    for (const call of calls) {
      if (!call.failed) continue
      const key = failedCallKey(call)
      const count = (failuresInARow.get(key) ?? earlier.get(key) ?? 0) + 1
      failuresInARow.set(key, count)
      if (count > verdict.count)
        verdict = {
          action: repeatAction(count),
          kind: 'same_failure',
          toolName: call.name,
          count,
        }
    }
    return verdict
  }

  function stalledToolReminder(calls: FinishedCall[]): string | undefined {
    const reminders: string[] = []
    for (const call of calls) {
      const name = stalledToolKey(call)
      if (!call.failed || !FAILURE_THE_MODEL_CANNOT_FIX.test(call.result)) {
        outsideFailures.delete(name)
        continue
      }
      const count = (outsideFailures.get(name) ?? 0) + 1
      outsideFailures.set(name, count)
      if (count % STALLED_TOOL_LIMIT === 0)
        reminders.push(
          `${name} has failed ${count} times in a row for a reason you cannot fix by calling it again (sign-in, limit or connection). Stop using it for now. Continue another way, or tell the user what is needed.`,
        )
    }
    return reminders.join('\n') || undefined
  }

  function longJobReminder(request: string): string | undefined {
    const isDue =
      rounds >= LONG_JOB_ROUNDS &&
      (rounds - LONG_JOB_ROUNDS) % LONG_JOB_INTERVAL === 0
    if (!isDue || !request) return undefined
    return `You have been working for ${rounds} steps. This is the request again:\n\n${request}\n\nCompare it with what is done. Drop work that was not asked for, correct your task list, and continue with what is missing. Do not answer this reminder.`
  }

  function finalCheckReminder(
    reply: Message[],
    request: string,
  ): string | undefined {
    if (checkedAtEnd || rounds < FINAL_CHECK_ROUNDS || !request) return
    if (replyText(reply).endsWith('?')) return
    checkedAtEnd = true
    return `Before you finish, compare the result with the request, point by point:\n\n${request}\n\nIf a point is missing or was never checked, do it now. If everything is done and checked, give your final answer again without calling tools.`
  }

  function evidenceReminder(turnMessages: Message[]): string | undefined {
    if (remindedOfEvidence) return
    const reminder = evidenceReminderFor(
      buildTurnRecord(messagesOfLastTurn(turnMessages), ''),
    )
    if (reminder) remindedOfEvidence = true
    return reminder
  }

  function intentNudgeReminder(reply: Message[]): string | undefined {
    if (nudgedAnnouncedIntent) return
    const calledTool = reply
      .flatMap(blocksOf)
      .some(block => block.type === 'tool_use')
    if (calledTool || !announcesAction(replyText(reply))) return
    nudgedAnnouncedIntent = true
    return INTENT_NUDGE_REMINDER
  }

  function emptyReplyReminder(reply: Message[]): string | undefined {
    if (lostToolCall(reply) && lostCallRetries < MAX_LOST_CALL_RETRIES) {
      lostCallRetries++
      return 'You stopped to call a tool, but no tool call arrived. If you still need the tool, call it now with the normal tool call format. Do not write the call as text.'
    }
    const answeredThroughTool = lastTools.some(name =>
      TOOLS_THAT_CAN_END_A_TURN.has(name),
    )
    if (retriedEmptyReply || answeredThroughTool || !lastTools.length) return
    if (replyText(reply)) return
    retriedEmptyReply = true
    return 'Your last reply was empty. Look at the tool results above. If work is left, continue it. If it is done, tell the user what you did and what you found.'
  }

  function openTaskReminder(
    reply: Message[],
    openTasks: string[],
  ): string | undefined {
    if (!openTasks.length || !calledToolsSinceReminder) return
    if (taskReminders >= MAX_OPEN_TASK_REMINDERS) return
    if (replyText(reply).endsWith('?')) return
    taskReminders++
    calledToolsSinceReminder = false
    const listed = openTasks
      .slice(0, MAX_LISTED_TASKS)
      .map(task => `- ${task}`)
      .join('\n')
    return `Your task list still has open items:\n${listed}\n\nContinue with them now. If one is already done, mark it completed. If you cannot continue without the user, or an item is no longer needed, say so in one or two sentences and stop.`
  }

  return {
    recordCalls,
    stalledToolReminder,
    emptyReplyReminder,
    longJobReminder,
    finalCheckReminder,
    evidenceReminder,
    intentNudgeReminder,
    openTaskReminder,
    usedTaskList: () => taskListUsed,
  }
}

function failureMessage(verdict: RepeatVerdict): string {
  const fact = `The same ${verdict.toolName} call, with the same input, has failed ${verdict.count} times in a row.`
  return verdict.action === 'last_chance'
    ? `${fact} Do not make it again. Change the input or the approach, or stop calling tools and tell the user what is blocking you. One more failure of this call ends this turn.`
    : `${fact} Sending it again will fail again. Read the error, then change the input or the approach.`
}

export function repeatMessage(verdict: RepeatVerdict): string {
  if (verdict.kind === 'same_failure') return failureMessage(verdict)
  const fact = `You have made the same ${verdict.toolName} call ${verdict.count} times and got the same result each time.`
  return verdict.action === 'last_chance'
    ? `${fact} Do not make it again. Try something clearly different, or stop calling tools and tell the user what is blocking you. One more identical call ends this turn.`
    : `${fact} Repeating it will not change the result. Use what you already have, or try a different approach.`
}

export function repeatStopMessage(verdict: RepeatVerdict): string {
  if (verdict.kind === 'same_failure')
    return `Stopped: the same ${verdict.toolName} call, with the same input, failed ${verdict.count} times in a row. Tell the model what to try instead, or switch models.`
  return `Stopped: the model made the same ${verdict.toolName} call ${verdict.count} times and got the same result each time. Tell it what to try instead, or switch models.`
}

export function turnGuardsApply(querySource: string): boolean {
  if (getSettings_DEPRECATED()?.turnGuards === false) return false
  return (
    querySource === 'sdk' ||
    querySource.startsWith('repl_main_thread') ||
    querySource.startsWith('agent:')
  )
}

function resultText(content: unknown): string {
  return typeof content === 'string' ? content : JSON.stringify(content ?? '')
}

export function innerCall(call: ToolCall): ToolCall {
  if (call.name !== EXECUTE_TOOL_NAME) return call
  const input = call.input as
    | { tool_name?: unknown; params?: unknown }
    | undefined
  if (typeof input?.tool_name !== 'string') return call
  return { id: call.id, name: input.tool_name, input: input.params ?? {} }
}

function changesSomething(
  call: ToolCall,
  toolUseContext: ToolUseContext,
): boolean {
  const tool = findToolByName(toolUseContext.options.tools, call.name)
  const parsed = tool?.inputSchema.safeParse(call.input)
  if (!tool || !parsed?.success) return false
  try {
    return !tool.isReadOnly(parsed.data)
  } catch {
    return false
  }
}

export function finishedCalls(
  calls: ToolCall[],
  toolResults: Message[],
  toolUseContext: ToolUseContext,
): FinishedCall[] {
  const results = new Map(
    toolResults
      .flatMap(blocksOf)
      .filter(block => block.type === 'tool_result')
      .map(block => [block.tool_use_id, block]),
  )
  return calls.map(wrapped => {
    const call = innerCall(wrapped)
    const result = results.get(call.id)
    const text = resultText(result?.content)
    const failed =
      Boolean(result?.is_error) ||
      (call !== wrapped && text.startsWith(EXTRA_TOOL_DID_NOT_RUN))
    return {
      ...call,
      result: text,
      failed,
      madeProgress: !failed && changesSomething(call, toolUseContext),
    }
  })
}

export async function findOpenTasks(
  toolUseContext: ToolUseContext,
): Promise<string[]> {
  if (toolUseContext.agentId) return []
  const appState = toolUseContext.getAppState()
  if (appState.toolPermissionContext.mode === 'plan') return []
  const waitingForBackgroundWork = Object.values(appState.tasks ?? {}).some(
    task => task.status === 'running' || task.status === 'pending',
  )
  if (waitingForBackgroundWork) return []
  if (!isTodoV2Enabled())
    return (appState.todos?.[getSessionId()] ?? [])
      .filter(todo => todo.status !== 'completed')
      .map(todo => todo.content)
  const tasks = await listTasks(getTaskListId())
  return tasks
    .filter(task => task.status !== 'completed' && !task.owner)
    .map(task => `#${task.id} ${task.subject}`)
}
