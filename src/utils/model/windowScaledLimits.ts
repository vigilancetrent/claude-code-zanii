import { resolveOpenAIModel } from '@ant/model-provider'
import { getMainLoopModel } from './model.js'
import { getModelCapability } from './modelCapabilities.js'
import { getAPIProvider } from './providers.js'

export const SINGLE_RESULT_WINDOW_SHARE = 1 / 8
export const MIN_SINGLE_RESULT_TOKENS = 1_000
export const CHARS_PER_TOKEN = 4

export function limitForWindow(
  fixedLimit: number,
  windowTokens: number | undefined,
  unitsPerToken = 1,
): number {
  if (!windowTokens || !Number.isFinite(windowTokens) || windowTokens <= 0)
    return fixedLimit
  const share = Math.max(
    MIN_SINGLE_RESULT_TOKENS,
    Math.floor(windowTokens * SINGLE_RESULT_WINDOW_SHARE),
  )
  return Math.min(fixedLimit, share * unitsPerToken)
}

export function knownOpenAIContextWindow(
  model: string,
  provider: string = getAPIProvider(),
): number | undefined {
  if (provider !== 'openai' || process.env.OPENAI_AUTH_MODE) return undefined
  const capability =
    getModelCapability(resolveOpenAIModel(model)) ?? getModelCapability(model)
  return capability?.max_input_tokens
}

export function currentModelWindow(): number | undefined {
  if (getAPIProvider() !== 'openai') return undefined
  return knownOpenAIContextWindow(getMainLoopModel())
}

export function windowLimitNote(limit: number, unit: string): string {
  return `This model's context window limits a single tool result to ${limit} ${unit}.`
}
