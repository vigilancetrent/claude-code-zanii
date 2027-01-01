export const MIN_OUTPUT_TOKENS = 1_024
export const OUTPUT_SAFETY_MARGIN_TOKENS = 2_048

export function fitOutputTokensToWindow(params: {
  outputLimit: number
  contextWindow: number | undefined
  promptTokens: number
}): number {
  const { outputLimit, contextWindow, promptTokens } = params
  if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0)
    return outputLimit
  const room = Math.floor(
    contextWindow - promptTokens - OUTPUT_SAFETY_MARGIN_TOKENS,
  )
  return Math.min(outputLimit, Math.max(MIN_OUTPUT_TOKENS, room))
}

export function estimatePromptTokens(params: {
  tokensFromLastReply: number
  roughMessageTokens: number
  roughSystemAndToolTokens: number
}): number {
  return Math.max(
    params.tokensFromLastReply,
    params.roughMessageTokens + params.roughSystemAndToolTokens,
  )
}
