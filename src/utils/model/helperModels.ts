import { resolveOpenAIModel } from '@ant/model-provider'
import { recordHarnessEvent } from '../harnessEvents.js'
import { getSettings_DEPRECATED } from '../settings/settings.js'
import { isModelAlias } from './aliases.js'
import { type APIProvider, getAPIProvider } from './providers.js'

const CONTEXT_WINDOW_TAG = /\[(1|2)m\]$/i
const MAX_MODELS_NAMED_IN_WARNING = 12
const SIDE_TASK_PROVIDERS: readonly APIProvider[] = ['openai', 'gemini', 'grok']
const SIGN_IN_AUTH_MODES: readonly string[] = ['chatgpt', 'kimi']

export type HelperModelSetting = {
  source: string
  model: string | undefined
}

export type UnservedHelperModel = {
  source: string
  model: string
}

function withoutContextWindowTag(model: string): string {
  return model.trim().replace(CONTEXT_WINDOW_TAG, '').trim()
}

function isServed(model: string, servedModelIds: readonly string[]): boolean {
  const wanted = withoutContextWindowTag(model).toLowerCase()
  return servedModelIds.some(id => id.toLowerCase() === wanted)
}

export function isPlainOpenAIServer(
  provider: APIProvider,
  authMode: string | undefined,
): boolean {
  return (
    provider === 'openai' && !SIGN_IN_AUTH_MODES.includes(authMode ?? 'none')
  )
}

export function resolveOpenAITierModel(params: {
  tierOverride?: string
  mainChoice?: string | null
  primaryModel?: string
}): string | undefined {
  if (params.tierOverride) return params.tierOverride
  const choice = withoutContextWindowTag(params.mainChoice ?? '')
  if (choice && !isModelAlias(choice.toLowerCase())) return choice
  return params.primaryModel || undefined
}

export function pickServedModel(
  candidate: string,
  fallback: string,
  servedModelIds: readonly string[] | null,
): string {
  if (!servedModelIds || servedModelIds.length === 0) return candidate
  return isServed(candidate, servedModelIds) ? candidate : fallback
}

export function findUnservedHelperModels(
  settings: readonly HelperModelSetting[],
  servedModelIds: readonly string[] | null,
): UnservedHelperModel[] {
  if (!servedModelIds || servedModelIds.length === 0) return []
  return settings.flatMap(({ source, model }) => {
    const name = withoutContextWindowTag(model ?? '')
    if (!name || isModelAlias(name.toLowerCase())) return []
    return isServed(name, servedModelIds) ? [] : [{ source, model: name }]
  })
}

export function describeUnservedHelperModel(
  unserved: UnservedHelperModel,
  servedModelIds: readonly string[],
): string {
  const named = servedModelIds.slice(0, MAX_MODELS_NAMED_IN_WARNING)
  const unnamedCount = servedModelIds.length - named.length
  const more = unnamedCount > 0 ? ` and ${unnamedCount} more` : ''
  return `${unserved.source} is set to "${unserved.model}", which the server does not list. The main model is used in its place. The server lists: ${named.join(', ')}${more}.`
}

let servedModelIds: readonly string[] | null = null
let announceFirstModelList: (ids: readonly string[] | null) => void = () => {}
const firstModelList = new Promise<readonly string[] | null>(resolve => {
  announceFirstModelList = resolve
})
const recordedFallbacks = new Set<string>()

export function setServedModelIds(ids: readonly string[] | null): void {
  servedModelIds = ids && ids.length > 0 ? ids : null
}

export function announceServedModelIds(): void {
  announceFirstModelList(servedModelIds)
}

export function getServedModelIds(): readonly string[] | null {
  if (!servedModelIds) return null
  if (!isPlainOpenAIServer(getAPIProvider(), process.env.OPENAI_AUTH_MODE)) {
    return null
  }
  return servedModelIds
}

export function helperModelOrMain(
  candidate: string,
  getMainModel: () => string,
  source: string,
): string {
  const served = getServedModelIds()
  if (!served) return candidate
  const sentName = resolveOpenAIModel(candidate)
  const mainModel = getMainModel()
  if (pickServedModel(sentName, mainModel, served) === sentName) {
    return candidate
  }
  const fallbackKey = `${source}:${candidate}`
  if (!recordedFallbacks.has(fallbackKey)) {
    recordedFallbacks.add(fallbackKey)
    recordHarnessEvent(
      'helper_model_fallback',
      `${source} ${candidate} is not served, using ${mainModel}`,
    )
  }
  return mainModel
}

export function getSideTaskModel(provider: APIProvider): string | undefined {
  if (!SIDE_TASK_PROVIDERS.includes(provider)) return undefined
  return getSettings_DEPRECATED()?.sideTaskModel?.trim() || undefined
}

function readHelperModelSettings(): HelperModelSetting[] {
  const settings = getSettings_DEPRECATED()
  return [
    {
      source: 'CLAUDE_CODE_SUBAGENT_MODEL',
      model: process.env.CLAUDE_CODE_SUBAGENT_MODEL,
    },
    {
      source: 'OPENAI_DEFAULT_HAIKU_MODEL',
      model: process.env.OPENAI_DEFAULT_HAIKU_MODEL,
    },
    {
      source: 'OPENAI_DEFAULT_SONNET_MODEL',
      model: process.env.OPENAI_DEFAULT_SONNET_MODEL,
    },
    {
      source: 'OPENAI_DEFAULT_OPUS_MODEL',
      model: process.env.OPENAI_DEFAULT_OPUS_MODEL,
    },
    { source: 'The planModel setting', model: settings?.planModel },
    { source: 'The sideTaskModel setting', model: settings?.sideTaskModel },
  ]
}

export async function getHelperModelWarnings(): Promise<string[]> {
  await firstModelList
  const served = getServedModelIds()
  if (!served) return []
  return findUnservedHelperModels(readHelperModelSettings(), served).map(
    unserved => describeUnservedHelperModel(unserved, served),
  )
}
