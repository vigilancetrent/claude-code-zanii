import {
  isDeferredTool,
  SEARCH_EXTRA_TOOLS_TOOL_NAME,
} from '@claude-code-best/builtin-tools/tools/SearchExtraToolsTool/prompt.js'
import { getSystemPrompt } from '../../constants/prompts.js'
import { resolveOpenAIMaxTokens } from '../../services/api/openai/requestBody.js'
import { roughTokenCountEstimation } from '../../services/tokenEstimation.js'
import { getEmptyToolPermissionContext, type Tools } from '../../Tool.js'
import { getTools } from '../../tools.js'
import { toolToAPISchema } from '../../utils/api.js'
import {
  getContextWindowForModel,
  getModelMaxOutputTokens,
  has1mContext,
  MODEL_CONTEXT_WINDOW_DEFAULT,
} from '../../utils/context.js'
import {
  getInitialEffortSetting,
  resolveAppliedEffort,
} from '../../utils/effort.js'
import { isLeanMode, toLeanTool } from '../../utils/model/leanMode.js'
import { getMainLoopModel } from '../../utils/model/model.js'
import { getModelCapability } from '../../utils/model/modelCapabilities.js'
import {
  currentModelProfile,
  currentProfileTarget,
  modelProfilePath,
  modelProfilesDirectory,
  readModelProfile,
} from '../../utils/model/modelProfile.js'
import { getAPIProvider } from '../../utils/model/providers.js'
import { activeServerProfile } from '../../utils/model/serverProfile.js'
import { isSearchExtraToolsEnabled } from '../../utils/searchExtraTools.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import {
  describeEnvSource,
  describeModelSource,
  describeProviderSource,
  type SetupInput,
  type Sourced,
  type ToolDefinition,
} from './setupReport.js'

const SERVER_URL_ENV: Record<string, string> = {
  openai: 'OPENAI_BASE_URL',
  gemini: 'GEMINI_BASE_URL',
  grok: 'GROK_BASE_URL',
  firstParty: 'ANTHROPIC_BASE_URL',
}

function shownModelProfile(
  provider: string,
  flagModel: string | undefined,
): SetupInput['modelProfile'] {
  const target =
    provider === 'openai'
      ? currentProfileTarget(process.env, flagModel)
      : undefined
  if (!target) return undefined
  const directory = modelProfilesDirectory()
  return {
    path: modelProfilePath(directory, target),
    profile: readModelProfile(directory, target),
  }
}

function contextWindowFor(model: string): Sourced<number> {
  const value = getContextWindowForModel(model)
  if (process.env.OPENAI_AUTH_MODE)
    return { value, source: 'account model catalog' }
  if (has1mContext(model)) return { value, source: '[1m] model suffix' }
  if (getModelCapability(model)?.max_input_tokens === value)
    return { value, source: 'model list from the server' }
  if (value === MODEL_CONTEXT_WINDOW_DEFAULT)
    return { value, source: 'built-in default' }
  return { value, source: 'built-in model table' }
}

async function outputLimitFor(
  model: string,
  provider: string,
): Promise<Sourced<number>> {
  const modelLimit = getModelMaxOutputTokens(model)
  if (provider !== 'openai') {
    const { getMaxOutputTokensForModel } = await import(
      '../../services/api/claude.js'
    )
    const value = getMaxOutputTokensForModel(model)
    return {
      value,
      source:
        process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS &&
        value !== modelLimit.default
          ? 'environment CLAUDE_CODE_MAX_OUTPUT_TOKENS'
          : 'built-in default for this model',
    }
  }
  const value = resolveOpenAIMaxTokens(modelLimit.upperLimit)
  if (value !== modelLimit.upperLimit)
    return {
      value,
      source: parseInt(process.env.OPENAI_MAX_TOKENS ?? '', 10)
        ? 'environment OPENAI_MAX_TOKENS'
        : 'environment CLAUDE_CODE_MAX_OUTPUT_TOKENS',
    }
  return {
    value,
    source:
      getModelCapability(model)?.max_tokens === value
        ? 'model list from the server'
        : 'built-in upper limit for this model',
  }
}

function effortFor(
  model: string,
  envSource: (name: string) => string,
): Sourced<string | number | null> {
  const saved = getInitialEffortSetting()
  const value = resolveAppliedEffort(model, saved) ?? null
  if (process.env.CLAUDE_CODE_EFFORT_LEVEL)
    return { value, source: envSource('CLAUDE_CODE_EFFORT_LEVEL') }
  if (value === null)
    return { value, source: 'this model takes no effort level' }
  return {
    value,
    source: saved ? 'settings effortLevel' : 'default for this model',
  }
}

async function splitTools(
  tools: Tools,
  model: string,
): Promise<{ loaded: Tools; deferredToolNames: string[] }> {
  const searchEnabled = await isSearchExtraToolsEnabled(
    model,
    tools,
    async () => getEmptyToolPermissionContext(),
    [],
  )
  if (!searchEnabled) return { loaded: tools, deferredToolNames: [] }
  const isDeferred = (tool: Tools[number]): boolean =>
    isDeferredTool(tool) && tool.name !== SEARCH_EXTRA_TOOLS_TOOL_NAME
  return {
    loaded: tools.filter(tool => !isDeferred(tool)),
    deferredToolNames: tools.filter(isDeferred).map(tool => tool.name),
  }
}

async function toToolDefinitions(
  loaded: Tools,
  allTools: Tools,
  model: string,
): Promise<ToolDefinition[]> {
  const schemas = await Promise.all(
    loaded.map(tool =>
      toolToAPISchema(tool, {
        getToolPermissionContext: async () => getEmptyToolPermissionContext(),
        tools: allTools,
        agents: [],
        model,
      }),
    ),
  )
  const sent = isLeanMode() ? schemas.map(toLeanTool) : schemas
  return sent.map(schema => {
    const fields = schema as unknown as Record<string, unknown>
    return {
      name: String(fields.name ?? ''),
      description:
        typeof fields.description === 'string' ? fields.description : '',
      schema: fields.input_schema,
    }
  })
}

export async function collectSetupInput(
  flagModel?: string,
): Promise<SetupInput> {
  const settings = getInitialSettings()
  const provider = getAPIProvider()
  const model = flagModel || getMainLoopModel()
  const envSource = (name: string): string =>
    describeEnvSource(name, settings.env, process.env)
  const tools = getTools(getEmptyToolPermissionContext())
  const { loaded, deferredToolNames } = await splitTools(tools, model)
  const serverUrlEnv = SERVER_URL_ENV[provider]

  return {
    provider: {
      value: provider,
      source: describeProviderSource(provider, settings.modelType, envSource),
    },
    model: {
      value: model,
      source: describeModelSource({
        flagModel,
        provider,
        env: process.env,
        settingsModel: settings.model,
        envSource,
      }),
    },
    serverUrl: serverUrlEnv ? process.env[serverUrlEnv] : undefined,
    lean: {
      provider,
      model: process.env.OPENAI_MODEL,
      signedIn: Boolean(process.env.OPENAI_AUTH_MODE),
      override: process.env.CCZ_PROMPT,
      serverSetting: activeServerProfile()?.prompt,
      profileStyle: currentModelProfile()?.chosen.promptStyle,
    },
    systemPrompt: await getSystemPrompt(tools, model),
    loadedTools: await toToolDefinitions(loaded, tools, model),
    deferredToolNames,
    contextWindow: contextWindowFor(model),
    outputLimit: await outputLimitFor(model, provider),
    effort: effortFor(model, envSource),
    estimateTokens: roughTokenCountEstimation,
    modelProfile: shownModelProfile(provider, flagModel),
  }
}
