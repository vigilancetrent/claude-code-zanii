import { getFeatureValue_CACHED_MAY_BE_STALE } from '../services/analytics/growthbook.js'
import { isLeanMode } from '../utils/model/leanMode.js'
import { type APIProvider, getAPIProvider } from '../utils/model/providers.js'

const SELECTOR_PROVIDERS: ReadonlySet<APIProvider> = new Set([
  'firstParty',
  'bedrock',
  'vertex',
  'foundry',
])

export type MemoryIndexChoice = {
  selectorFlag: boolean
  provider: APIProvider
  leanPrompt: boolean
}

export function providerUsesMemorySelector(provider: APIProvider): boolean {
  return SELECTOR_PROVIDERS.has(provider)
}

export function chooseMemorySelector(
  choice: Pick<MemoryIndexChoice, 'selectorFlag' | 'provider'>,
): boolean {
  return choice.selectorFlag && providerUsesMemorySelector(choice.provider)
}

export function chooseIndexInUserContext(choice: MemoryIndexChoice): boolean {
  if (!choice.selectorFlag) return true
  return !providerUsesMemorySelector(choice.provider) && !choice.leanPrompt
}

function isSelectorFlagOn(): boolean {
  return getFeatureValue_CACHED_MAY_BE_STALE('tengu_moth_copse', false)
}

export function usesMemorySelector(): boolean {
  return chooseMemorySelector({
    selectorFlag: isSelectorFlagOn(),
    provider: getAPIProvider(),
  })
}

export function isMemoryIndexInUserContext(): boolean {
  return chooseIndexInUserContext({
    selectorFlag: isSelectorFlagOn(),
    provider: getAPIProvider(),
    leanPrompt: isLeanMode(),
  })
}
