// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import { isUltrathinkEnabled } from './thinking.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from './settings/settings.js'
import { isProSubscriber, isMaxSubscriber, isTeamSubscriber } from './auth.js'
import { getFeatureValue_CACHED_MAY_BE_STALE } from 'src/services/analytics/growthbook.js'
import { getAPIProvider } from './model/providers.js'
import { isAdaptiveThinkingClaude } from './model/claudeGeneration.js'
import { get3PModelCapabilityOverride } from './model/modelSupportOverrides.js'
import { isEnvTruthy } from './envUtils.js'
import type { EffortLevel } from 'src/entrypoints/sdk/runtimeTypes.js'
import { resolveAntModel } from './model/antModels.js'
import { getAntModelOverrideConfig } from './model/antModels.js'
import {
  isChatGPTAuthMode,
  isChatGPTCodexReasoningModel,
} from './model/chatgptModels.js'

export type { EffortLevel }

// NOTE: 'ultracode' is NOT an effort level. It is a session-scoped multi-agent
// orchestration opt-in injected by the harness (claude.ai/client) as a
// system-reminder, orthogonal to the effort parameter. EffortLevel / EffortValue
// must never include 'ultracode'; /effort only accepts the levels below.
export const EFFORT_LEVELS = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const satisfies readonly EffortLevel[]

export type EffortValue = EffortLevel | number

// @[MODEL LAUNCH]: Add the new model to the allowlist if it supports the effort parameter.
export function modelSupportsEffort(model: string): boolean {
  const m = model.toLowerCase()
  if (isEnvTruthy(process.env.CLAUDE_CODE_ALWAYS_ENABLE_EFFORT)) {
    return true
  }
  const supported3P = get3PModelCapabilityOverride(model, 'effort')
  if (supported3P !== undefined) {
    return supported3P
  }
  // OpenAI/Gemini adapters translate effort themselves (reasoning_effort /
  // thinkingBudget / thinking toggle), so every model there "supports" it.
  // Grok is left out: xAI rejects reasoning_effort on grok-4.
  const provider = getAPIProvider()
  // Kimi requests never carry reasoning_effort, so do not offer the control.
  if (provider === 'openai' && process.env.OPENAI_AUTH_MODE === 'kimi') {
    return false
  }
  if (provider === 'openai' || provider === 'gemini') {
    return true
  }
  if (
    getAPIProvider() === 'openai' &&
    isChatGPTAuthMode() &&
    isChatGPTCodexReasoningModel(model)
  ) {
    return true
  }
  // Supported by a subset of Claude 4 models
  if (isAdaptiveThinkingClaude(m) || m.includes('deepseek-v4-pro')) {
    return true
  }
  // Exclude any other known legacy models (haiku, older opus/sonnet variants)
  if (m.includes('haiku') || m.includes('sonnet') || m.includes('opus')) {
    return false
  }

  // IMPORTANT: Do not change the default effort support without notifying
  // the model launch DRI and research. This is a sensitive setting that can
  // greatly affect model quality and bashing.

  // Default to true for unknown model strings on 1P.
  // Do not default to true for 3P as they have different formats for their
  // model strings (ex. anthropics/claude-code#30795)
  return getAPIProvider() === 'firstParty'
}

// Effort max/xhigh restrictions removed — all models that support effort
// can now use these levels. API errors are the user's responsibility.
export function modelSupportsMaxEffort(_model: string): boolean {
  const supported3P = get3PModelCapabilityOverride(_model, 'max_effort')
  if (supported3P !== undefined) {
    return supported3P
  }
  return true
}

export function modelSupportsXhighEffort(_model: string): boolean {
  const supported3P = get3PModelCapabilityOverride(_model, 'xhigh_effort')
  if (supported3P !== undefined) {
    return supported3P
  }
  return true
}

export function isEffortLevel(value: string): value is EffortLevel {
  return (EFFORT_LEVELS as readonly string[]).includes(value)
}

export function parseEffortValue(value: unknown): EffortValue | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  if (typeof value === 'number' && isValidNumericEffort(value)) {
    return value
  }
  const str = String(value).toLowerCase()
  if (isEffortLevel(str)) {
    return str
  }
  const numericValue = parseInt(str, 10)
  if (!isNaN(numericValue) && isValidNumericEffort(numericValue)) {
    return numericValue
  }
  return undefined
}

/**
 * Numeric values are model-default only and not persisted.
 * 'max' is session-scoped for external users (ants can persist it).
 * Write sites call this before saving to settings so the Zod schema
 * (which only accepts string levels) never rejects a write.
 */
export function toPersistableEffort(
  value: EffortValue | undefined,
): EffortLevel | undefined {
  if (
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh'
  ) {
    return value
  }
  if (value === 'max' && process.env.USER_TYPE === 'ant') {
    return value
  }
  return undefined
}

export function getInitialEffortSetting(): EffortLevel | undefined {
  // toPersistableEffort filters 'max' for non-ants on read, so a manually
  // edited settings.json doesn't leak session-scoped max into a fresh session.
  return toPersistableEffort(getInitialSettings().effortLevel)
}

/**
 * Decide what effort level (if any) to persist when the user selects a model
 * in ModelPicker. Keeps an explicit prior /effort choice sticky even when it
 * matches the picked model's default, while letting purely-default and
 * session-ephemeral effort (CLI --effort, EffortCallout default) fall through
 * to undefined so it follows future model-default changes.
 *
 * priorPersisted must come from userSettings on disk
 * (getSettingsForSource('userSettings')?.effortLevel), NOT merged settings
 * (project/policy layers would leak into the user's global settings.json)
 * and NOT AppState.effortValue (includes session-scoped sources that
 * deliberately do not write to settings.json).
 */
export function resolvePickerEffortPersistence(
  picked: EffortLevel | undefined,
  modelDefault: EffortLevel,
  priorPersisted: EffortLevel | undefined,
  toggledInPicker: boolean,
): EffortLevel | undefined {
  const hadExplicit = priorPersisted !== undefined || toggledInPicker
  return hadExplicit || picked !== modelDefault ? picked : undefined
}

export function getEffortEnvOverride(): EffortValue | null | undefined {
  const envOverride = process.env.CLAUDE_CODE_EFFORT_LEVEL
  return envOverride?.toLowerCase() === 'unset' ||
    envOverride?.toLowerCase() === 'auto'
    ? null
    : parseEffortValue(envOverride)
}

/**
 * Resolve the effort value that will actually be sent to the API for a given
 * model, following the full precedence chain:
 *   env CLAUDE_CODE_EFFORT_LEVEL → appState.effortValue → model default
 *
 * Returns undefined when no effort parameter should be sent (env set to
 * 'unset', or no default exists for the model).
 */
export function resolveAppliedEffort(
  model: string,
  appStateEffortValue: EffortValue | undefined,
  querySource?: string,
): EffortValue | undefined {
  const envOverride = getEffortEnvOverride()
  if (envOverride === null) {
    return undefined
  }
  const settings = getInitialSettings()
  const baseEffort =
    envOverride ?? appStateEffortValue ?? getDefaultEffortForModel(model)
  const taskClass = getEffortTaskClass(querySource)
  return resolveTaskEffort({
    taskClass: taskClass === 'subagent' ? 'main' : taskClass,
    baseEffort,
    taskOverrides: settings.effortByTask,
    modelSupportsEffort: modelSupportsEffort(model),
    maxEffortLevel: settings.maxEffortLevel,
  })
}

export type EffortTaskClass = 'main' | 'subagent' | 'side' | 'compact'

export type EffortTaskOverrides = Partial<
  Record<Exclude<EffortTaskClass, 'main'>, EffortLevel>
>

export const SIDE_TASK_DEFAULT_EFFORT: EffortLevel = 'low'
export const COMPACT_TASK_DEFAULT_EFFORT: EffortLevel = 'medium'

const MAIN_QUERY_SOURCES = new Set([
  'sdk',
  'main_loop',
  'user',
  'speculation',
  'workflow',
])
const SUBAGENT_QUERY_SOURCE_PREFIX = 'agent:'
const COMPACT_QUERY_SOURCE = 'compact'

export function getEffortTaskClass(querySource?: string): EffortTaskClass {
  if (!querySource) return 'main'
  if (querySource.startsWith('repl_main_thread')) return 'main'
  if (MAIN_QUERY_SOURCES.has(querySource)) return 'main'
  if (querySource.startsWith(SUBAGENT_QUERY_SOURCE_PREFIX)) return 'subagent'
  if (querySource === COMPACT_QUERY_SOURCE) return 'compact'
  return 'side'
}

function lowerEffort(a: EffortValue, b: EffortLevel): EffortValue {
  if (typeof a !== 'string') return b
  return EFFORT_LEVELS.indexOf(a) < EFFORT_LEVELS.indexOf(b) ? a : b
}

export function resolveTaskEffort(input: {
  taskClass: EffortTaskClass
  baseEffort: EffortValue | undefined
  taskOverrides?: EffortTaskOverrides
  agentEffort?: EffortValue
  modelSupportsEffort: boolean
  maxEffortLevel?: EffortLevel
}): EffortValue | undefined {
  const { taskClass, baseEffort, taskOverrides, maxEffortLevel } = input
  if (!input.modelSupportsEffort) {
    return clampEffortToMax(baseEffort, maxEffortLevel)
  }
  let effort = baseEffort
  if (taskClass === 'subagent') {
    effort = input.agentEffort ?? taskOverrides?.subagent ?? baseEffort
  } else if (taskClass === 'side' || taskClass === 'compact') {
    const override = taskOverrides?.[taskClass]
    const taskDefault =
      taskClass === 'side'
        ? SIDE_TASK_DEFAULT_EFFORT
        : COMPACT_TASK_DEFAULT_EFFORT
    effort =
      override ??
      (baseEffort === undefined
        ? taskDefault
        : lowerEffort(baseEffort, taskDefault))
  }
  return clampEffortToMax(effort, maxEffortLevel)
}

/** settings.maxEffortLevel caps string levels; numeric (ant-only) passes through. */
export function clampEffortToMax(
  value: EffortValue | undefined,
  max: EffortLevel | undefined,
): EffortValue | undefined {
  if (value === undefined || max === undefined || typeof value !== 'string') {
    return value
  }
  return EFFORT_LEVELS.indexOf(value) > EFFORT_LEVELS.indexOf(max) ? max : value
}

export function getSelectableEffortLevels(model: string): EffortLevel[] {
  const max = getInitialSettings().maxEffortLevel
  return EFFORT_LEVELS.filter(
    level =>
      (level !== 'xhigh' || modelSupportsXhighEffort(model)) &&
      (level !== 'max' || modelSupportsMaxEffort(model)) &&
      clampEffortToMax(level, max) === level,
  )
}

export function stepEffortLevel(
  current: EffortLevel,
  direction: 1 | -1,
  allowed: readonly EffortLevel[],
): EffortLevel | undefined {
  if (allowed.length === 0) return undefined
  const rank = EFFORT_LEVELS.indexOf(current)
  const candidates =
    direction === 1
      ? allowed.filter(level => EFFORT_LEVELS.indexOf(level) > rank)
      : allowed.filter(level => EFFORT_LEVELS.indexOf(level) < rank).reverse()
  return candidates[0]
}

/**
 * Resolve the effort level to show the user. Wraps resolveAppliedEffort
 * with the 'high' fallback (what the API uses when no effort param is sent).
 * Single source of truth for the status bar and /effort output (CC-1088).
 */
export function getDisplayedEffortLevel(
  model: string,
  appStateEffort: EffortValue | undefined,
): EffortLevel {
  const resolved = resolveAppliedEffort(model, appStateEffort) ?? 'high'
  return convertEffortValueToLevel(resolved)
}

/**
 * Build the ` with {level} effort` suffix shown in Logo/Spinner.
 * Returns empty string if the user hasn't explicitly set an effort value.
 * Delegates to resolveAppliedEffort() so the displayed level matches what
 * the API actually receives (including max→high clamp for non-Opus models).
 */
export function getEffortSuffix(
  model: string,
  effortValue: EffortValue | undefined,
): string {
  if (effortValue === undefined) return ''
  const resolved = resolveAppliedEffort(model, effortValue)
  if (resolved === undefined) return ''
  return ` with ${convertEffortValueToLevel(resolved)} effort`
}

export function isValidNumericEffort(value: number): boolean {
  return Number.isInteger(value)
}

export function convertEffortValueToLevel(value: EffortValue): EffortLevel {
  if (typeof value === 'string') {
    // Runtime guard: value may come from remote config (GrowthBook) where
    // TypeScript types can't help us. Coerce unknown strings to 'high'
    // rather than passing them through unchecked.
    return isEffortLevel(value) ? value : 'high'
  }
  if (process.env.USER_TYPE === 'ant' && typeof value === 'number') {
    if (value <= 50) return 'low'
    if (value <= 85) return 'medium'
    if (value <= 100) return 'high'
    return 'max'
  }
  return 'high'
}

/**
 * Get user-facing description for effort levels
 *
 * @param level The effort level to describe
 * @returns Human-readable description
 */
export function getEffortLevelDescription(level: EffortLevel): string {
  switch (level) {
    case 'low':
      return 'Quick, straightforward implementation with minimal overhead'
    case 'medium':
      return 'Balanced approach with standard implementation and testing'
    case 'high':
      return 'Comprehensive implementation with extensive testing and documentation'
    case 'xhigh':
      return 'Extended reasoning beyond high, short of max'
    case 'max':
      return 'Maximum capability with deepest reasoning'
  }
}

/**
 * Get user-facing description for effort values (both string and numeric)
 *
 * @param value The effort value to describe
 * @returns Human-readable description
 */
export function getEffortValueDescription(value: EffortValue): string {
  if (process.env.USER_TYPE === 'ant' && typeof value === 'number') {
    return `[ANT-ONLY] Numeric effort value of ${value}`
  }

  if (typeof value === 'string') {
    return getEffortLevelDescription(value)
  }
  return 'Balanced approach with standard implementation and testing'
}

export type OpusDefaultEffortConfig = {
  enabled: boolean
  dialogTitle: string
  dialogDescription: string
}

const OPUS_DEFAULT_EFFORT_CONFIG_DEFAULT: OpusDefaultEffortConfig = {
  enabled: true,
  dialogTitle: 'We recommend medium effort for Opus',
  dialogDescription:
    'Effort determines how long Claude thinks for when completing your task. We recommend medium effort for most tasks to balance speed and intelligence and maximize rate limits. Use ultrathink to trigger high effort when needed.',
}

export function getOpusDefaultEffortConfig(): OpusDefaultEffortConfig {
  const config = getFeatureValue_CACHED_MAY_BE_STALE(
    'tengu_grey_step2',
    OPUS_DEFAULT_EFFORT_CONFIG_DEFAULT,
  )
  return {
    ...OPUS_DEFAULT_EFFORT_CONFIG_DEFAULT,
    ...config,
  }
}

// @[MODEL LAUNCH]: Update the default effort levels for new models
export function getDefaultEffortForModel(
  model: string,
): EffortValue | undefined {
  if (process.env.USER_TYPE === 'ant') {
    const config = getAntModelOverrideConfig()
    const isDefaultModel =
      config?.defaultModel !== undefined &&
      model.toLowerCase() === (config.defaultModel as string).toLowerCase()
    if (isDefaultModel && config?.defaultModelEffortLevel) {
      return config.defaultModelEffortLevel as EffortValue
    }
    const antModel = resolveAntModel(model)
    if (antModel) {
      if (antModel.defaultEffortLevel) {
        return antModel.defaultEffortLevel
      }
      if (antModel.defaultEffortValue !== undefined) {
        return antModel.defaultEffortValue
      }
    }
    // Always default ants to undefined/high
    return undefined
  }

  // IMPORTANT: Do not change the default effort level without notifying
  // the model launch DRI and research. Default effort is a sensitive setting
  // that can greatly affect model quality and bashing.

  if (
    getAPIProvider() === 'openai' &&
    isChatGPTAuthMode() &&
    isChatGPTCodexReasoningModel(model)
  ) {
    return 'medium'
  }

  // Default effort on Opus 4.6 to medium for Pro.
  // Max/Team also get medium when the tengu_grey_step2 config is enabled.
  if (
    model.toLowerCase().includes('opus-4-7') ||
    model.toLowerCase().includes('opus-4-6')
  ) {
    if (isProSubscriber()) {
      return 'high'
    }
    if (
      getOpusDefaultEffortConfig().enabled &&
      (isMaxSubscriber() || isTeamSubscriber())
    ) {
      return 'high'
    }
  }

  // Fable and Mythos: most of the capability gain arrives by high, and early
  // stops are more common below it, so do not lower them to medium.
  if (/fable|mythos/.test(model.toLowerCase())) {
    return 'high'
  }

  // When ultrathink feature is on, default effort to medium (ultrathink bumps to high)
  if (isUltrathinkEnabled() && modelSupportsEffort(model)) {
    return 'medium'
  }

  // Fallback to undefined, which means we don't set an effort level. This
  // should resolve to high effort level in the API.
  return undefined
}

export function persistEffortLevel(value: EffortValue): {
  error: Error | null
} {
  const persistable = toPersistableEffort(value)
  if (persistable === undefined) return { error: null }
  return updateSettingsForSource('userSettings', { effortLevel: persistable })
}
