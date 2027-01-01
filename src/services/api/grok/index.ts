import { isHarnessMarkerEnabled } from 'src/utils/harnessMarker.js'
import type {
  BetaToolUnion,
  BetaUsage,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { SystemPrompt } from '../../../utils/systemPromptType.js'
import type { Message } from '../../../types/message.js'
import type { Tools } from '../../../Tool.js'
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsStreaming,
} from 'openai/resources/chat/completions/completions.mjs'
import { getGrokClient } from './client.js'
import { streamAssistantReply } from '../openai/assistantOutputs.js'
import { resolveOpenAIMaxTokens } from '../openai/requestBody.js'
import {
  type RequestOutput,
  type RetryWait,
  withRequestRetry,
} from '../requestRetryLoop.js'
import { startTimedRequest, withStreamTimeouts } from '../streamTimeout.js'
import { getModelMaxOutputTokens } from '../../../utils/context.js'
import { getGatewayHintHeaders } from '../gatewayHints.js'
import {
  anthropicMessagesToOpenAI,
  anthropicToolsToOpenAI,
  anthropicToolChoiceToOpenAI,
  adaptOpenAIStreamToAnthropic,
  resolveGrokModel,
} from '@ant/model-provider'
import { normalizeMessagesForAPI } from '../../../utils/messages.js'
import { toolToAPISchema } from '../../../utils/api.js'
import { logForDebugging } from '../../../utils/debug.js'
import { addToTotalSessionCost } from '../../../cost-tracker.js'
import { calculateUSDCost } from '../../../utils/modelCost.js'
import { recordLLMObservation } from '../../../services/langfuse/tracing.js'
import {
  convertMessagesToLangfuse,
  convertOutputToLangfuse,
  convertToolsToLangfuse,
} from '../../../services/langfuse/convert.js'
import type { Options } from '../claude.js'

export async function* queryModelGrok(
  messages: Message[],
  systemPrompt: SystemPrompt,
  tools: Tools,
  signal: AbortSignal,
  options: Options,
  retryWait?: RetryWait,
): AsyncGenerator<RequestOutput, void> {
  yield* withRequestRetry(
    'Grok',
    signal,
    () => requestModelGrok(messages, systemPrompt, tools, signal, options),
    retryWait,
  )
}

async function* requestModelGrok(
  messages: Message[],
  systemPrompt: SystemPrompt,
  tools: Tools,
  signal: AbortSignal,
  options: Options,
): AsyncGenerator<RequestOutput, void> {
  const grokModel = resolveGrokModel(options.model)
  const messagesForAPI = normalizeMessagesForAPI(messages, tools, {
    markHarnessText: isHarnessMarkerEnabled(),
  })

  const toolSchemas = await Promise.all(
    tools.map(tool =>
      toolToAPISchema(tool, {
        getToolPermissionContext: options.getToolPermissionContext,
        tools,
        agents: options.agents,
        allowedAgentTypes: options.allowedAgentTypes,
        model: options.model,
      }),
    ),
  )
  const standardTools = toolSchemas.filter(
    (t): t is BetaToolUnion & { type: string } => {
      const anyT = t as unknown as Record<string, unknown>
      return (
        anyT.type !== 'advisor_20260301' && anyT.type !== 'computer_20250124'
      )
    },
  )

  const openaiMessages = anthropicMessagesToOpenAI(messagesForAPI, systemPrompt)
  const openaiTools = anthropicToolsToOpenAI(standardTools)
  const openaiToolChoice = anthropicToolChoiceToOpenAI(options.toolChoice)

  const client = getGrokClient({
    maxRetries: 0,
    fetchOverride: options.fetchOverride as typeof fetch | undefined,
    source: options.querySource,
  })

  logForDebugging(
    `[Grok] Calling model=${grokModel}, messages=${openaiMessages.length}, tools=${openaiTools.length}`,
  )

  const maxTokens = resolveOpenAIMaxTokens(
    getModelMaxOutputTokens(grokModel).upperLimit,
    options.maxOutputTokensOverride,
  )
  const timedRequest = startTimedRequest(signal)
  const stream = await client.chat.completions.create(
    {
      model: grokModel,
      messages: openaiMessages,
      ...(openaiTools.length > 0 && {
        tools: openaiTools,
        ...(openaiToolChoice && { tool_choice: openaiToolChoice }),
      }),
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: maxTokens,
      ...(options.temperatureOverride !== undefined && {
        temperature: options.temperatureOverride,
      }),
    } as ChatCompletionCreateParamsStreaming,
    {
      signal: timedRequest.signal,
      headers: getGatewayHintHeaders({
        querySource: options.querySource,
        agentId: options.agentId,
        messages,
      }),
    },
  )

  const startedAt = Date.now()
  const reply = yield* streamAssistantReply(
    adaptOpenAIStreamToAnthropic(
      withStreamTimeouts(
        stream as AsyncIterable<ChatCompletionChunk>,
        timedRequest,
      ),
      grokModel,
    ),
    { model: grokModel, tools, agentId: options.agentId, maxTokens },
  )
  const { usage } = reply

  if (usage.input_tokens + usage.output_tokens > 0) {
    addToTotalSessionCost(
      calculateUSDCost(grokModel, usage as unknown as BetaUsage),
      usage as unknown as BetaUsage,
      options.model,
    )
  }

  recordLLMObservation(options.langfuseTrace ?? null, {
    model: grokModel,
    provider: 'grok',
    input: convertMessagesToLangfuse(messagesForAPI, systemPrompt),
    output: convertOutputToLangfuse(reply.assistantMessages),
    usage,
    startTime: new Date(startedAt),
    endTime: new Date(),
    completionStartTime:
      reply.timeToFirstTokenMs > 0
        ? new Date(startedAt + reply.timeToFirstTokenMs)
        : undefined,
    tools: convertToolsToLangfuse(toolSchemas as unknown[]),
  })
}
