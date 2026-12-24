import { useEffect, useRef } from 'react'
import { getCacheSharingParams } from '../commands/compact/compact.js'
import { getUserContext } from '../context.js'
import {
  getAutoCompactThreshold,
  isAutoCompactEnabled,
} from '../services/compact/autoCompact.js'
import {
  buildPostCompactMessages,
  compactConversation,
} from '../services/compact/compact.js'
import {
  type IdleCompactConfig,
  resolveIdleCompactConfig,
  shouldIdleCompact,
} from '../services/compact/idleCompact.js'
import { runPostCompactCleanup } from '../services/compact/postCompactCleanup.js'
import { setLastSummarizedMessageId } from '../services/SessionMemory/sessionMemoryUtils.js'
import type { ToolUseContext } from '../Tool.js'
import type { Message } from '../types/message.js'
import { logError } from '../utils/log.js'
import { getMessagesAfterCompactBoundary } from '../utils/messages.js'
import type { QueryGuard } from '../utils/QueryGuard.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import { tokenCountWithEstimation } from '../utils/tokens.js'

type IdleCompactOptions = {
  messages: readonly Message[]
  isLoading: boolean
  inputValue: string
  mainLoopModel: string
  queryGuard: QueryGuard
  getToolUseContext: (
    messages: Message[],
    newMessages: Message[],
    abortController: AbortController,
    mainLoopModel: string,
  ) => ToolUseContext
  onStart: (controller: AbortController) => void
  onEnd: () => void
  onCompacted: (messages: Message[]) => void
}

async function compactWhileIdle(
  messages: Message[],
  context: ToolUseContext,
): Promise<Message[]> {
  const result = await compactConversation(
    messages,
    context,
    await getCacheSharingParams(context, messages),
    true,
    undefined,
    true,
  )
  setLastSummarizedMessageId(undefined)
  getUserContext.cache.clear?.()
  runPostCompactCleanup()
  return buildPostCompactMessages(result)
}

export function useIdleCompact(options: IdleCompactOptions): void {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const controllerRef = useRef<AbortController | null>(null)
  const attemptedMessagesRef = useRef<readonly Message[] | null>(null)

  useEffect(() => {
    if (options.inputValue.length > 0) controllerRef.current?.abort()
  }, [options.inputValue])

  useEffect(() => {
    if (controllerRef.current || options.isLoading || options.inputValue) return
    const config = resolveIdleCompactConfig(
      getSettings_DEPRECATED()?.idleCompact,
    )
    if (!config.enabled) return
    const idleSince = Date.now()
    const timer = setTimeout(() => {
      void runIfStillIdle(config, idleSince)
    }, config.idleMs)
    return () => clearTimeout(timer)
  }, [options.isLoading, options.inputValue, options.messages])

  async function runIfStillIdle(
    config: IdleCompactConfig,
    idleSince: number,
  ): Promise<void> {
    const current = optionsRef.current
    const model = current.mainLoopModel
    const messages = getMessagesAfterCompactBoundary(
      current.messages as Message[],
    )
    const ready = shouldIdleCompact(
      {
        config,
        autoCompactEnabled: isAutoCompactEnabled(),
        isTurnRunning: current.queryGuard.isActive,
        isCompacting: controllerRef.current !== null,
        hasDraftInput: current.inputValue.length > 0,
        alreadyAttempted: attemptedMessagesRef.current === current.messages,
        idleSince,
        tokenCount: tokenCountWithEstimation(messages),
        autoCompactThreshold: getAutoCompactThreshold(model),
      },
      Date.now(),
    )
    if (!ready) return
    const generation = current.queryGuard.tryStart()
    if (generation === null) return
    attemptedMessagesRef.current = current.messages
    const controller = new AbortController()
    controllerRef.current = controller
    current.onStart(controller)
    try {
      const context = current.getToolUseContext(
        current.messages as Message[],
        [],
        controller,
        model,
      )
      const compacted = await compactWhileIdle(messages, context)
      if (!controller.signal.aborted) current.onCompacted(compacted)
    } catch (error) {
      if (!controller.signal.aborted) logError(error)
    } finally {
      if (controller.signal.aborted) attemptedMessagesRef.current = null
      controllerRef.current = null
      current.onEnd()
      current.queryGuard.end(generation)
    }
  }
}
