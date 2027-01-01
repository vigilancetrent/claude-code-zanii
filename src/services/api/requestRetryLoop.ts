import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import type { SDKAssistantMessageError } from '../../entrypoints/agentSdkTypes.js'
import type {
  AssistantMessage,
  StreamEvent,
  SystemAPIErrorMessage,
} from '../../types/message.js'
import { logForDebugging } from '../../utils/debug.js'
import { recordHarnessEvent } from '../../utils/harnessEvents.js'
import {
  createAssistantAPIErrorMessage,
  createSystemAPIErrorMessage,
} from '../../utils/messages.js'
import { sleep } from '../../utils/sleep.js'
import { contextOverflowErrorMessage } from './errors.js'
import { isRateLimited, retryDelayMs } from './openai/requestRetry.js'

export type RequestOutput =
  | StreamEvent
  | AssistantMessage
  | SystemAPIErrorMessage

export type RetryWait = (ms: number, signal: AbortSignal) => Promise<void>

export function createRequestErrorMessage(error: unknown): AssistantMessage {
  const message = error instanceof Error ? error.message : String(error)
  const overflow = contextOverflowErrorMessage(error)
  if (overflow) return overflow
  if (isRateLimited(error))
    return createAssistantAPIErrorMessage({
      content: `API Error: ${message}`,
      error: 'rate_limit',
    })
  return createAssistantAPIErrorMessage({
    content: `API Error: ${message}`,
    apiError: 'api_error',
    error: (error instanceof Error
      ? error
      : new Error(message)) as unknown as SDKAssistantMessageError,
  })
}

export async function* withRequestRetry(
  label: string,
  signal: AbortSignal,
  sendRequest: () => AsyncGenerator<RequestOutput, void>,
  wait: RetryWait = sleep,
): AsyncGenerator<RequestOutput, void> {
  const startedAt = Date.now()
  let answered = false
  for (let tries = 1; ; tries++) {
    let failure: unknown
    try {
      for await (const output of sendRequest()) {
        if (output.type === 'assistant') answered = true
        yield output
      }
      return
    } catch (error) {
      failure = error
    }
    const delay =
      answered || signal.aborted
        ? undefined
        : retryDelayMs(failure, {
            tries,
            elapsedMs: Date.now() - startedAt,
            unattended: getIsNonInteractiveSession(),
          })
    if (delay === undefined) {
      yield createRequestErrorMessage(failure)
      return
    }
    logForDebugging(
      `[${label}] request failed (${String(failure)}), try ${tries + 1} in ${delay}ms`,
      { level: 'warn' },
    )
    recordHarnessEvent('request_retry', String(failure))
    yield createSystemAPIErrorMessage(
      failure as Parameters<typeof createSystemAPIErrorMessage>[0],
      delay,
      tries,
      tries + 1,
    )
    await wait(delay, signal)
  }
}
