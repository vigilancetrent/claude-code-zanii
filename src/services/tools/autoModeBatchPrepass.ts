import type { ToolUseBlock } from '@anthropic-ai/sdk/resources/index.mjs'
import { findToolByName, type Tool, type ToolUseContext } from '../../Tool.js'
import { logForDebugging } from '../../utils/debug.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { errorMessage } from '../../utils/errors.js'
import { recordHarnessEvent } from '../../utils/harnessEvents.js'
import {
  AUTO_BATCH_REVIEW_ENV_NAME,
  type BatchReviewCall,
  type BatchReviewOutcome,
  forgetBatchVerdicts,
  MAIN_THREAD_REVIEW_SCOPE,
  MIN_BATCH_REVIEW_CALLS,
  reviewToolCallsAsBatch,
  sessionBatchVerdicts,
} from '../../utils/permissions/autoModeBatchReview.js'
import {
  isAutoModeClassifierActive,
  needsAutoModeClassifierReview,
} from '../../utils/permissions/permissions.js'
import {
  describeActionForClassifier,
  formatActionForClassifier,
  requestYoloBatchVerdicts,
} from '../../utils/permissions/yoloClassifier.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

function isAutoModeBatchReviewSwitchedOn(): boolean {
  return (
    isEnvTruthy(process.env[AUTO_BATCH_REVIEW_ENV_NAME]) ||
    getInitialSettings().autoModeBatchReview === true
  )
}

export function shouldReviewToolCallsAsBatch(context: ToolUseContext): boolean {
  return (
    isAutoModeBatchReviewSwitchedOn() &&
    isAutoModeClassifierActive(context.getAppState().toolPermissionContext.mode)
  )
}

function reviewScope(context: ToolUseContext): string {
  return context.agentId ?? MAIN_THREAD_REVIEW_SCOPE
}

function observableInput(
  tool: Tool,
  parsedInput: Record<string, unknown>,
): Record<string, unknown> {
  if (!tool.backfillObservableInput) return parsedInput
  const clone = { ...parsedInput }
  tool.backfillObservableInput(clone)
  return clone
}

async function describeCallNeedingReview(
  block: ToolUseBlock,
  context: ToolUseContext,
): Promise<BatchReviewCall | null> {
  const tool = findToolByName(context.options.tools, block.name)
  const parsed = tool?.inputSchema.safeParse(block.input)
  if (!tool || !parsed?.success) return null
  const input = observableInput(tool, parsed.data as Record<string, unknown>)
  if (!(await needsAutoModeClassifierReview(tool, input, context))) return null
  const classifierInput = describeActionForClassifier(
    formatActionForClassifier(tool.name, input),
    context.options.tools,
  )
  if (classifierInput === '') return null
  return { toolUseID: block.id, toolName: tool.name, input, classifierInput }
}

async function collectCallsNeedingReview(
  blocks: readonly ToolUseBlock[],
  context: ToolUseContext,
): Promise<BatchReviewCall[]> {
  const calls: BatchReviewCall[] = []
  for (const block of blocks) {
    const call = await describeCallNeedingReview(block, context)
    if (call) calls.push(call)
  }
  return calls
}

function recordBatchReviewOutcome(outcome: BatchReviewOutcome): void {
  if (outcome.status === 'stored') {
    recordHarnessEvent(
      'auto_batch_review',
      `reviewed=${outcome.reviewed} saved_requests=${outcome.savedRequests} blocked=${outcome.blocked}`,
    )
  }
  if (outcome.status === 'discarded') {
    recordHarnessEvent(
      'auto_batch_review',
      `reviewed=0 saved_requests=-1 discarded=${outcome.why} calls=${outcome.reviewed}`,
    )
  }
}

export async function reviewResponseToolCalls(
  blocks: readonly ToolUseBlock[],
  context: ToolUseContext,
): Promise<void> {
  const scope = reviewScope(context)
  forgetBatchVerdicts(sessionBatchVerdicts, scope)
  if (blocks.length < MIN_BATCH_REVIEW_CALLS) return
  try {
    if (!shouldReviewToolCallsAsBatch(context)) return
    const outcome = await reviewToolCallsAsBatch({
      enabled: true,
      scope,
      calls: await collectCallsNeedingReview(blocks, context),
      requestVerdicts: classifierInputs =>
        requestYoloBatchVerdicts(
          context.messages,
          classifierInputs,
          context.options.tools,
          context.getAppState().toolPermissionContext,
          context.abortController.signal,
          context.langfuseRootTrace ?? context.langfuseTrace,
        ),
      store: sessionBatchVerdicts,
    })
    recordBatchReviewOutcome(outcome)
  } catch (error) {
    forgetBatchVerdicts(sessionBatchVerdicts, scope)
    logForDebugging(
      `Auto mode batch review was skipped, every call gets its own check: ${errorMessage(error)}`,
      { level: 'warn' },
    )
  }
}

export function forgetResponseReview(context: ToolUseContext): void {
  forgetBatchVerdicts(sessionBatchVerdicts, reviewScope(context))
}
