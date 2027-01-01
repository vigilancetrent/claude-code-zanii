import { isHarnessMarkerEnabled } from 'src/utils/harnessMarker.js'
import type {
  BetaToolUnion,
  BetaUsage,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { Message } from '../../../types/message.js'
import { type Tools } from '../../../Tool.js'
import { toolToAPISchema } from '../../../utils/api.js'
import { logForDebugging } from '../../../utils/debug.js'
import { normalizeMessagesForAPI } from '../../../utils/messages.js'
import { addToTotalSessionCost } from '../../../cost-tracker.js'
import { calculateUSDCost } from '../../../utils/modelCost.js'
import { getModelMaxOutputTokens } from '../../../utils/context.js'
import type { SystemPrompt } from '../../../utils/systemPromptType.js'
import type { ThinkingConfig } from '../../../utils/thinking.js'
import {
  type EffortValue,
  resolveAppliedEffort,
} from '../../../utils/effort.js'
import type { Options } from '../claude.js'
import { recordLLMObservation } from '../../../services/langfuse/tracing.js'
import {
  convertMessagesToLangfuse,
  convertOutputToLangfuse,
  convertToolsToLangfuse,
} from '../../../services/langfuse/convert.js'
import { GeminiRequestError, streamGeminiGenerateContent } from './client.js'
import { streamAssistantReply } from '../openai/assistantOutputs.js'
import { resolveOpenAIMaxTokens } from '../openai/requestBody.js'
import {
  type RequestOutput,
  type RetryWait,
  withRequestRetry,
} from '../requestRetryLoop.js'
import { getGatewayHintHeaders } from '../gatewayHints.js'
import {
  anthropicMessagesToGemini,
  resolveGeminiModel,
  adaptGeminiStreamToAnthropic,
  anthropicToolsToGemini,
  anthropicToolChoiceToGemini,
  GEMINI_THOUGHT_SIGNATURE_FIELD,
} from '@ant/model-provider'

const GEMINI_EFFORT_BUDGETS: Record<string, number> = {
  low: 1024,
  medium: 8192,
  high: 24576,
  xhigh: 32768,
  max: -1,
}

export function effortToGeminiThinkingBudget(
  effort: EffortValue | undefined,
): number | undefined {
  return typeof effort === 'string' ? GEMINI_EFFORT_BUDGETS[effort] : undefined
}

const OUTPUT_LIMIT_REJECTED = /max_?output_?tokens/i
const modelsWithoutOutputLimit = new Set<string>()

function isOutputLimitRejection(error: unknown): boolean {
  return (
    error instanceof GeminiRequestError &&
    error.status === 400 &&
    OUTPUT_LIMIT_REJECTED.test(error.message)
  )
}

export async function* queryModelGemini(
  messages: Message[],
  systemPrompt: SystemPrompt,
  tools: Tools,
  signal: AbortSignal,
  options: Options,
  thinkingConfig: ThinkingConfig,
  retryWait?: RetryWait,
): AsyncGenerator<RequestOutput, void> {
  yield* withRequestRetry(
    'Gemini',
    signal,
    async function* () {
      const geminiModel = resolveGeminiModel(options.model)
      const sendRequest = () =>
        requestModelGemini(
          geminiModel,
          messages,
          systemPrompt,
          tools,
          signal,
          options,
          thinkingConfig,
        )
      try {
        yield* sendRequest()
      } catch (error) {
        if (
          !isOutputLimitRejection(error) ||
          modelsWithoutOutputLimit.has(geminiModel)
        )
          throw error
        modelsWithoutOutputLimit.add(geminiModel)
        logForDebugging(
          `[Gemini] ${geminiModel} rejected maxOutputTokens, sending the request without it`,
        )
        yield* sendRequest()
      }
    },
    retryWait,
  )
}

async function* requestModelGemini(
  geminiModel: string,
  messages: Message[],
  systemPrompt: SystemPrompt,
  tools: Tools,
  signal: AbortSignal,
  options: Options,
  thinkingConfig: ThinkingConfig,
): AsyncGenerator<RequestOutput, void> {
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
      const anyTool = t as unknown as Record<string, unknown>
      return (
        anyTool.type !== 'advisor_20260301' &&
        anyTool.type !== 'computer_20250124'
      )
    },
  )

  const { contents, systemInstruction } = anthropicMessagesToGemini(
    messagesForAPI,
    systemPrompt,
  )
  const geminiTools = anthropicToolsToGemini(standardTools)
  const toolChoice = anthropicToolChoiceToGemini(options.toolChoice)
  const thinkingBudget =
    thinkingConfig.type === 'enabled'
      ? thinkingConfig.budgetTokens
      : effortToGeminiThinkingBudget(
          resolveAppliedEffort(
            options.model,
            options.effortValue,
            options.querySource,
          ),
        )

  const maxTokens = resolveOpenAIMaxTokens(
    getModelMaxOutputTokens(geminiModel).upperLimit,
    options.maxOutputTokensOverride,
  )

  const stream = streamGeminiGenerateContent({
    model: geminiModel,
    signal,
    fetchOverride: options.fetchOverride as typeof fetch | undefined,
    extraHeaders: getGatewayHintHeaders({
      querySource: options.querySource,
      agentId: options.agentId,
      messages,
    }),
    body: {
      contents,
      ...(systemInstruction && { systemInstruction }),
      ...(geminiTools.length > 0 && { tools: geminiTools }),
      ...(toolChoice && {
        toolConfig: {
          functionCallingConfig: toolChoice,
        },
      }),
      generationConfig: {
        ...(!modelsWithoutOutputLimit.has(geminiModel) && {
          maxOutputTokens: maxTokens,
        }),
        ...(options.temperatureOverride !== undefined && {
          temperature: options.temperatureOverride,
        }),
        ...(thinkingConfig.type !== 'disabled' && {
          thinkingConfig: {
            includeThoughts: true,
            ...(thinkingBudget !== undefined && { thinkingBudget }),
          },
        }),
      },
    },
  })

  logForDebugging(
    `[Gemini] Calling model=${geminiModel}, messages=${contents.length}, tools=${geminiTools.length}`,
  )

  const startedAt = Date.now()
  const reply = yield* streamAssistantReply(
    adaptGeminiStreamToAnthropic(stream, geminiModel),
    {
      model: geminiModel,
      tools,
      agentId: options.agentId,
      maxTokens,
      toolSignatureField: GEMINI_THOUGHT_SIGNATURE_FIELD,
    },
  )
  const { usage } = reply

  if (usage.input_tokens + usage.output_tokens > 0) {
    addToTotalSessionCost(
      calculateUSDCost(geminiModel, usage as unknown as BetaUsage),
      usage as unknown as BetaUsage,
      options.model,
    )
  }

  recordLLMObservation(options.langfuseTrace ?? null, {
    model: geminiModel,
    provider: 'gemini',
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
    thinking:
      thinkingConfig.type !== 'disabled'
        ? {
            type: thinkingConfig.type,
            ...(thinkingConfig.type === 'enabled' && {
              budgetTokens: thinkingConfig.budgetTokens,
            }),
          }
        : undefined,
  })
}
