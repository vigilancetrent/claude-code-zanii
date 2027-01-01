import type {
  BetaMessage,
  BetaRawMessageStreamEvent,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { ChatGPTResponsesState } from '@ant/model-provider'
import { randomUUID } from 'crypto'
import type { SDKAssistantMessageError } from '../../../entrypoints/agentSdkTypes.js'
import type { Tools } from '../../../Tool.js'
import type { AgentId } from '../../../types/ids.js'
import type {
  AssistantMessage,
  StreamEvent,
  SystemAPIErrorMessage,
} from '../../../types/message.js'
import { recordHarnessEvent } from '../../../utils/harnessEvents.js'
import {
  createAssistantAPIErrorMessage,
  normalizeContentFromAPI,
} from '../../../utils/messages.js'
import { FILTERED_REPLY_MESSAGE, updateOpenAIUsage } from './openaiShared.js'
import { recoverToolCallsFromText } from './textToolCalls.js'

export type ReplyUsage = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

export type StreamedReply = {
  usage: ReplyUsage
  timeToFirstTokenMs: number
  assistantMessages: AssistantMessage[]
}

export function assembleFinalAssistantOutputs(params: {
  partialMessage: BetaMessage | null
  contentBlocks: Record<number, Record<string, unknown>>
  tools: Tools
  agentId: string | undefined
  usage: {
    input_tokens: number
    output_tokens: number
    cache_creation_input_tokens: number
    cache_read_input_tokens: number
  }
  stopReason: string | null
  maxTokens: number
  chatgptResponses?: ChatGPTResponsesState
}): (AssistantMessage | SystemAPIErrorMessage)[] {
  const {
    partialMessage,
    contentBlocks,
    tools,
    agentId,
    usage,
    stopReason,
    maxTokens,
    chatgptResponses,
  } = params
  const outputs: (AssistantMessage | SystemAPIErrorMessage)[] = []

  const receivedBlocks = Object.keys(contentBlocks)
    .sort((a, b) => Number(a) - Number(b))
    .map(k => contentBlocks[Number(k)])
    .filter(
      block =>
        block && !(stopReason === 'refusal' && block.type === 'tool_use'),
    )
  const recoveredBlocks =
    stopReason === 'refusal' || stopReason === 'max_tokens'
      ? undefined
      : recoverToolCallsFromText(
          receivedBlocks as Record<string, unknown>[],
          tools,
        )
  if (recoveredBlocks) recordHarnessEvent('tool_call_recovered')
  const allBlocks = recoveredBlocks ?? receivedBlocks

  if ((allBlocks.length > 0 || chatgptResponses) && partialMessage) {
    outputs.push({
      message: {
        ...partialMessage,
        content: normalizeContentFromAPI(
          allBlocks as unknown as BetaMessage['content'],
          tools,
          agentId as AgentId | undefined,
        ),
        usage,
        stop_reason: stopReason,
        stop_sequence: null,
        ...(chatgptResponses ? { chatgptResponses } : {}),
      } as AssistantMessage['message'],
      requestId: undefined,
      type: 'assistant',
      uuid: randomUUID(),
      timestamp: new Date().toISOString(),
    } as AssistantMessage)
  }

  if (stopReason === 'refusal')
    outputs.push(createAssistantAPIErrorMessage(FILTERED_REPLY_MESSAGE))

  if (stopReason === 'max_tokens') {
    outputs.push(
      createAssistantAPIErrorMessage({
        content:
          `Output truncated: response exceeded the ${maxTokens} token limit. ` +
          `Set OPENAI_MAX_TOKENS or CLAUDE_CODE_MAX_OUTPUT_TOKENS to override.`,
        apiError: 'max_output_tokens',
        error: 'max_output_tokens',
      }),
    )
  }

  return outputs
}

const NO_USAGE: ReplyUsage = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}

type ContentBlock = Record<string, unknown>
type StartedBlock = Extract<
  BetaRawMessageStreamEvent,
  { type: 'content_block_start' }
>['content_block']
type BlockDelta = Extract<
  BetaRawMessageStreamEvent,
  { type: 'content_block_delta' }
>['delta']

function openBlock(started: StartedBlock): ContentBlock {
  if (started.type === 'tool_use') return { ...started, input: '' }
  if (started.type === 'text') return { ...started, text: '' }
  if (started.type === 'thinking')
    return { ...started, thinking: '', signature: '' }
  return { ...started }
}

function appendText(block: ContentBlock, field: string, text: string): void {
  block[field] = ((block[field] as string | undefined) || '') + text
}

function applyDelta(
  block: ContentBlock,
  delta: BlockDelta,
  toolSignatureField: string,
): void {
  if (delta.type === 'text_delta') appendText(block, 'text', delta.text)
  else if (delta.type === 'input_json_delta')
    appendText(block, 'input', delta.partial_json)
  else if (delta.type === 'thinking_delta')
    appendText(block, 'thinking', delta.thinking)
  else if (delta.type === 'signature_delta')
    block[block.type === 'thinking' ? 'signature' : toolSignatureField] =
      delta.signature
}

export async function* streamAssistantReply(
  events: AsyncIterable<BetaRawMessageStreamEvent>,
  params: {
    model: string
    tools: Tools
    agentId: string | undefined
    maxTokens: number
    toolSignatureField?: string
  },
): AsyncGenerator<
  StreamEvent | AssistantMessage | SystemAPIErrorMessage,
  StreamedReply
> {
  const contentBlocks: Record<number, ContentBlock> = {}
  const assistantMessages: AssistantMessage[] = []
  let partialMessage: BetaMessage | null = null
  let stopReason: string | null = null
  let usage = NO_USAGE
  let timeToFirstTokenMs = 0
  const startedAt = Date.now()

  function* finishReply(): Generator<AssistantMessage | SystemAPIErrorMessage> {
    for (const output of assembleFinalAssistantOutputs({
      partialMessage,
      contentBlocks,
      tools: params.tools,
      agentId: params.agentId,
      usage,
      stopReason,
      maxTokens: params.maxTokens,
    })) {
      if (output.type === 'assistant') assistantMessages.push(output)
      yield output
    }
    partialMessage = null
  }

  for await (const event of events) {
    if (event.type === 'message_start') {
      partialMessage = event.message
      timeToFirstTokenMs = Date.now() - startedAt
      if (event.message.usage)
        usage = {
          ...usage,
          ...(event.message.usage as unknown as ReplyUsage),
        }
    } else if (event.type === 'content_block_start') {
      contentBlocks[event.index] = openBlock(event.content_block)
    } else if (event.type === 'content_block_delta') {
      const block = contentBlocks[event.index]
      if (block)
        applyDelta(block, event.delta, params.toolSignatureField ?? 'signature')
    } else if (event.type === 'message_delta') {
      if (event.usage)
        usage = updateOpenAIUsage(
          usage,
          event.usage as unknown as Partial<ReplyUsage>,
        )
      if (event.delta.stop_reason != null) stopReason = event.delta.stop_reason
    } else if (event.type === 'message_stop') {
      yield* finishReply()
    }
    yield {
      type: 'stream_event',
      event,
      ...(event.type === 'message_start'
        ? { ttftMs: timeToFirstTokenMs }
        : undefined),
    } as StreamEvent
  }

  if (partialMessage) yield* finishReply()
  if (assistantMessages.length === 0) {
    const emptyReply = createAssistantAPIErrorMessage({
      content: `API Error: ${params.model} returned an empty response (no stream events). Check the endpoint or gateway. It may have returned an error body with HTTP 200.`,
      apiError: 'api_error',
      error: new Error('empty stream') as unknown as SDKAssistantMessageError,
    })
    assistantMessages.push(emptyReply)
    yield emptyReply
  }
  return { usage, timeToFirstTokenMs, assistantMessages }
}
