import type { ToolResultBlockParam } from '@anthropic-ai/sdk/resources/index.mjs'
import { PERSISTED_OUTPUT_TAG } from '../../constants/toolLimits.js'
import type { Message } from '../../types/message.js'

export const TRIM_TOOL_RESULT_BUDGET_CHARS = 8_000
export const TRIM_HEAD_CHARS = 2_000
export const TRIM_TAIL_CHARS = 2_000
export const TRIM_MARKER_PREFIX = '[Tool result trimmed to fit the context:'
export const TRIM_SWITCH_ENV_NAME = 'CCZ_TRIM_TOOL_RESULTS'

const LINE_BOUNDARY_SEARCH_CHARS = 200
const MARKER_RESERVE_CHARS = 300
const SMALLEST_TRIMMABLE_CHARS =
  TRIM_HEAD_CHARS + TRIM_TAIL_CHARS + MARKER_RESERVE_CHARS

type ToolResultContent = ToolResultBlockParam['content']

export type TrimToolResultsOutcome = {
  messages: Message[]
  trimmedResults: number
  removedChars: number
}

export type OverflowRecoveryPlan =
  | { step: 'compact' }
  | ({ step: 'trim_and_retry' } & TrimToolResultsOutcome)

function headEndIndex(text: string): number {
  const lastNewline = text.lastIndexOf('\n', TRIM_HEAD_CHARS - 1)
  const isNear = lastNewline >= TRIM_HEAD_CHARS - LINE_BOUNDARY_SEARCH_CHARS
  return isNear ? lastNewline + 1 : TRIM_HEAD_CHARS
}

function tailStartIndex(text: string): number {
  const start = text.length - TRIM_TAIL_CHARS
  const nextNewline = text.indexOf('\n', start - 1)
  const isNear =
    nextNewline !== -1 && nextNewline < start + LINE_BOUNDARY_SEARCH_CHARS
  return isNear ? nextNewline + 1 : start
}

export function trimMarkerLine(removedChars: number): string {
  return `${TRIM_MARKER_PREFIX} ${removedChars} characters removed from the middle. The full result is in the session transcript.]`
}

function trimText(
  text: string,
  budgetChars: number,
): { text: string; removedChars: number } | undefined {
  if (text.length <= Math.max(budgetChars, SMALLEST_TRIMMABLE_CHARS)) {
    return undefined
  }
  if (text.startsWith(PERSISTED_OUTPUT_TAG)) {
    return undefined
  }
  const head = text.slice(0, headEndIndex(text))
  const tail = text.slice(tailStartIndex(text))
  const removedChars = text.length - head.length - tail.length
  const headSeparator = head.endsWith('\n') ? '' : '\n'
  return {
    text: `${head}${headSeparator}${trimMarkerLine(removedChars)}\n${tail}`,
    removedChars,
  }
}

function trimToolResultContent(
  content: ToolResultContent,
  budgetChars: number,
): { content: ToolResultContent; removedChars: number } | undefined {
  if (typeof content === 'string') {
    const trimmed = trimText(content, budgetChars)
    return trimmed
      ? { content: trimmed.text, removedChars: trimmed.removedChars }
      : undefined
  }
  if (!Array.isArray(content)) {
    return undefined
  }
  let removedChars = 0
  const blocks = content.map(block => {
    if (block.type !== 'text') return block
    const trimmed = trimText(block.text, budgetChars)
    if (!trimmed) return block
    removedChars += trimmed.removedChars
    return { ...block, text: trimmed.text }
  })
  return removedChars > 0 ? { content: blocks, removedChars } : undefined
}

function isToolResultBlock(block: unknown): block is ToolResultBlockParam {
  return (
    typeof block === 'object' &&
    block !== null &&
    (block as { type?: unknown }).type === 'tool_result'
  )
}

export function trimOversizedToolResults(
  messages: readonly Message[],
  budgetChars: number = TRIM_TOOL_RESULT_BUDGET_CHARS,
): TrimToolResultsOutcome {
  const lastAssistantIndex = messages.findLastIndex(
    message => message.type === 'assistant',
  )
  let trimmedResults = 0
  let removedChars = 0
  const trimmedMessages = messages.map((message, index) => {
    const content = message.message?.content
    if (
      index >= lastAssistantIndex ||
      message.type !== 'user' ||
      !Array.isArray(content)
    ) {
      return message
    }
    let changed = false
    const blocks = content.map(block => {
      if (!isToolResultBlock(block)) return block
      const trimmed = trimToolResultContent(block.content, budgetChars)
      if (!trimmed) return block
      changed = true
      trimmedResults += 1
      removedChars += trimmed.removedChars
      return { ...block, content: trimmed.content }
    })
    if (!changed) return message
    return {
      ...message,
      message: { ...message.message, content: blocks },
    } as Message
  })
  return { messages: trimmedMessages, trimmedResults, removedChars }
}

export function planOverflowRecovery(input: {
  switchOn: boolean
  alreadyRetried: boolean
  messages: readonly Message[]
  budgetChars?: number
}): OverflowRecoveryPlan {
  if (!input.switchOn || input.alreadyRetried) {
    return { step: 'compact' }
  }
  const outcome = trimOversizedToolResults(input.messages, input.budgetChars)
  if (outcome.trimmedResults === 0) {
    return { step: 'compact' }
  }
  return { step: 'trim_and_retry', ...outcome }
}
