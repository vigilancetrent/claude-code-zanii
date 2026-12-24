export type ServerSpeedSample = {
  promptTokensPerSecond: number
  outputTokensPerSecond: number
}

export type ResponseTiming = {
  inputTokens: number
  outputTokens: number
  timeToFirstTokenMs: number
  totalMs: number
}

const DEFAULT_REQUEST_TIMEOUT_MS = 600_000
export const EXPECTED_SUMMARY_OUTPUT_TOKENS = 8_000
export const COMPACTION_TIMEOUT_SAFETY_FRACTION = 0.5
export const SLOW_SERVER_THRESHOLD_FLOOR_FRACTION = 0.5

export const MIN_INPUT_TOKENS_FOR_SAMPLE = 8_000
export const MIN_OUTPUT_TOKENS_FOR_SAMPLE = 64

const samplesByServerAndModel = new Map<string, ServerSpeedSample>()
const latestKeyByModel = new Map<string, string>()

export function computeServerSpeed(
  timing: ResponseTiming,
): ServerSpeedSample | null {
  const generationMs = timing.totalMs - timing.timeToFirstTokenMs
  if (
    timing.inputTokens < MIN_INPUT_TOKENS_FOR_SAMPLE ||
    timing.outputTokens < MIN_OUTPUT_TOKENS_FOR_SAMPLE ||
    timing.timeToFirstTokenMs <= 0 ||
    generationMs <= 0
  ) {
    return null
  }
  return {
    promptTokensPerSecond:
      timing.inputTokens / (timing.timeToFirstTokenMs / 1000),
    outputTokensPerSecond: timing.outputTokens / (generationMs / 1000),
  }
}

export function recordServerSpeed(
  baseUrl: string | undefined,
  model: string,
  timing: ResponseTiming,
): void {
  const sample = computeServerSpeed(timing)
  if (!sample) return
  const key = `${baseUrl ?? 'default'}|${model}`
  samplesByServerAndModel.set(key, sample)
  latestKeyByModel.set(model, key)
}

export function getServerSpeedForModel(
  model: string,
): ServerSpeedSample | undefined {
  const key = latestKeyByModel.get(model)
  return key ? samplesByServerAndModel.get(key) : undefined
}

export function resetServerSpeedForTesting(): void {
  samplesByServerAndModel.clear()
  latestKeyByModel.clear()
}

export function getRequestTimeoutMs(): number {
  const parsed = parseInt(process.env.API_TIMEOUT_MS || '', 10)
  return parsed > 0 ? parsed : DEFAULT_REQUEST_TIMEOUT_MS
}

export function estimateCompactionSeconds(
  sample: ServerSpeedSample,
  conversationTokens: number,
): number {
  return (
    conversationTokens / sample.promptTokensPerSecond +
    EXPECTED_SUMMARY_OUTPUT_TOKENS / sample.outputTokensPerSecond
  )
}

export function getSlowServerCompactThreshold(
  baseThreshold: number,
  effectiveWindow: number,
  sample: ServerSpeedSample | undefined,
  timeoutMs: number,
): number {
  if (!sample) return baseThreshold
  const budgetSeconds = (timeoutMs / 1000) * COMPACTION_TIMEOUT_SAFETY_FRACTION
  if (estimateCompactionSeconds(sample, baseThreshold) <= budgetSeconds) {
    return baseThreshold
  }
  const outputSeconds =
    EXPECTED_SUMMARY_OUTPUT_TOKENS / sample.outputTokensPerSecond
  const affordableTokens = Math.floor(
    Math.max(0, budgetSeconds - outputSeconds) * sample.promptTokensPerSecond,
  )
  const floor = Math.floor(
    effectiveWindow * SLOW_SERVER_THRESHOLD_FLOOR_FRACTION,
  )
  return Math.min(baseThreshold, Math.max(floor, affordableTokens))
}
