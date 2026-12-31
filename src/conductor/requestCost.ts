import {
  COST_FABLE_52_FAST,
  COST_OPUS_55_FAST,
  COST_TIER_30_150,
  getConfiguredModelCosts,
  MODEL_COSTS,
  type ModelCosts,
} from '../utils/modelCost.js'
import { getCanonicalName } from '../utils/model/model.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import type { ConductorModelPrice, ConductorPricing } from './jobFile.js'
import type { AnswerFacts } from './wireFormat.js'

const MICROS_PER_DOLLAR = 1_000_000
const TOKENS_PER_PRICE_UNIT = 1_000_000n
const LONG_CACHE_WRITE_INPUT_MULTIPLE = 2
const HAIKU_55 = 'claude-haiku-5-5'
const HAIKU_55_PRICED_PROMPT_TOKENS = 100_000

const FAST_SPEED_COSTS: Record<string, ModelCosts> = {
  'claude-opus-4-6': COST_TIER_30_150,
  'claude-opus-5-5': COST_OPUS_55_FAST,
  'claude-fable-5-2': COST_FABLE_52_FAST,
}

type MicroRates = {
  input: number
  output: number
  cacheRead: number | null
  cacheWrite: number | null
  longCacheWrite: number | null
  webSearch: number | null
}

type SettingsPricing = NonNullable<
  Parameters<typeof getConfiguredModelCosts>[1]
>

function toMicros(dollars: number): number {
  return Math.round(dollars * MICROS_PER_DOLLAR)
}

function ratesFromJob(price: ConductorModelPrice): MicroRates {
  const cacheWrite = price.cache_write_micros_per_million ?? null
  return {
    input: price.input_micros_per_million,
    output: price.output_micros_per_million,
    cacheRead: price.cache_read_micros_per_million ?? null,
    cacheWrite,
    longCacheWrite: cacheWrite,
    webSearch: null,
  }
}

function ratesFromSettings(
  model: string,
  pricing: SettingsPricing | undefined,
): MicroRates | null {
  const costs = getConfiguredModelCosts(model, pricing)
  if (!costs) return null
  const cacheWrite = toMicros(costs.promptCacheWriteTokens)
  return {
    input: toMicros(costs.inputTokens),
    output: toMicros(costs.outputTokens),
    cacheRead: toMicros(costs.promptCacheReadTokens),
    cacheWrite,
    longCacheWrite: cacheWrite,
    webSearch: null,
  }
}

function builtInRates(model: string, facts: AnswerFacts): MicroRates | null {
  const name = getCanonicalName(model)
  const costs = facts.isFastSpeed ? FAST_SPEED_COSTS[name] : MODEL_COSTS[name]
  if (!costs) return null
  const promptTokens =
    (facts.inputTokens ?? 0) +
    (facts.cacheReadTokens ?? 0) +
    (facts.cacheWriteTokens ?? 0)
  if (name === HAIKU_55 && promptTokens > HAIKU_55_PRICED_PROMPT_TOKENS) {
    return null
  }
  return {
    input: toMicros(costs.inputTokens),
    output: toMicros(costs.outputTokens),
    cacheRead: toMicros(costs.promptCacheReadTokens),
    cacheWrite: toMicros(costs.promptCacheWriteTokens),
    longCacheWrite: toMicros(
      costs.inputTokens * LONG_CACHE_WRITE_INPUT_MULTIPLE,
    ),
    webSearch: toMicros(costs.webSearchRequests),
  }
}

function sumCharges(charges: [count: number, rate: number | null][]) {
  let total = 0n
  for (const [count, rate] of charges) {
    if (count === 0) continue
    if (rate === null) return null
    total += BigInt(count) * BigInt(rate)
  }
  return total
}

export function chargeMicros(
  facts: AnswerFacts,
  rates: MicroRates,
): number | null {
  if (facts.inputTokens === null || facts.outputTokens === null) return null
  const longCacheWrites = facts.longCacheWriteTokens
  const shortCacheWrites = Math.max(
    0,
    (facts.cacheWriteTokens ?? 0) - longCacheWrites,
  )
  const tokenCharge = sumCharges([
    [facts.inputTokens, rates.input],
    [facts.outputTokens, rates.output],
    [facts.cacheReadTokens ?? 0, rates.cacheRead],
    [shortCacheWrites, rates.cacheWrite],
    [longCacheWrites, rates.longCacheWrite],
  ])
  const searchCharge = sumCharges([[facts.webSearches, rates.webSearch]])
  if (tokenCharge === null || searchCharge === null) return null
  const rounded =
    (tokenCharge + TOKENS_PER_PRICE_UNIT / 2n) / TOKENS_PER_PRICE_UNIT
  return Number(rounded + searchCharge)
}

export function priceRequest(
  model: string,
  facts: AnswerFacts,
  jobPricing: ConductorPricing | null,
  settingsPricing: SettingsPricing | undefined = getSettings_DEPRECATED()
    ?.modelPricing,
): number | null {
  const jobPrice =
    jobPricing && Object.hasOwn(jobPricing, model) ? jobPricing[model] : null
  const rates = jobPrice
    ? ratesFromJob(jobPrice)
    : (ratesFromSettings(model, settingsPricing) ?? builtInRates(model, facts))
  return rates ? chargeMicros(facts, rates) : null
}
