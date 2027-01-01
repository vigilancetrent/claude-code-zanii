import { chooseLeanMode, isOpenModel } from '../../utils/model/leanMode.js'
import { formatModelProfile, type ShownModelProfile } from './modelProfile.js'

const SECTION_NAME_MAX_CHARS = 60
const PROVIDER_MODEL_ENV: Record<string, string> = {
  openai: 'OPENAI_MODEL',
  gemini: 'GEMINI_MODEL',
  grok: 'GROK_MODEL',
}
const PROVIDER_SWITCH_ENV: Record<string, string> = {
  bedrock: 'CLAUDE_CODE_USE_BEDROCK',
  vertex: 'CLAUDE_CODE_USE_VERTEX',
  foundry: 'CLAUDE_CODE_USE_FOUNDRY',
  openai: 'CLAUDE_CODE_USE_OPENAI',
  gemini: 'CLAUDE_CODE_USE_GEMINI',
  grok: 'CLAUDE_CODE_USE_GROK',
}

export type LeanInputs = {
  provider: string
  model?: string
  signedIn?: boolean
  override?: string
  serverSetting?: 'lean' | 'full'
  profileStyle?: 'lean' | 'full'
}

export type Sourced<T> = { value: T; source: string }

export type ToolDefinition = {
  name: string
  description: string
  schema: unknown
}

export type SetupInput = {
  provider: Sourced<string>
  model: Sourced<string>
  serverUrl?: string
  lean: LeanInputs
  systemPrompt: string[]
  loadedTools: ToolDefinition[]
  deferredToolNames: string[]
  contextWindow: Sourced<number>
  outputLimit: Sourced<number>
  effort: Sourced<string | number | null>
  estimateTokens: (text: string) => number
  modelProfile?: ShownModelProfile
}

type Sized = { name: string; chars: number }

export type SetupReport = {
  provider: { name: string; source: string; host: string | null }
  model: { name: string; source: string }
  promptStyle: { style: 'lean' | 'full'; reason: string }
  systemPrompt: { chars: number; estimatedTokens: number; sections: Sized[] }
  loadedTools: {
    count: number
    chars: number
    estimatedTokens: number
    tools: Sized[]
  }
  deferredTools: { count: number; names: string[] }
  contextWindow: Sourced<number>
  outputLimit: Sourced<number>
  effort: Sourced<string | number | null>
  modelProfile: ShownModelProfile | null
}

export function hostOnly(url: string | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).host || null
  } catch {
    return null
  }
}

export function describeEnvSource(
  name: string,
  settingsEnv: Record<string, string | undefined> | undefined,
  processEnv: Record<string, string | undefined>,
): string {
  const fromSettings = settingsEnv?.[name]
  return fromSettings !== undefined && fromSettings === processEnv[name]
    ? `settings env ${name}`
    : `environment ${name}`
}

export function describeProviderSource(
  provider: string,
  settingsModelType: string | undefined,
  envSource: (name: string) => string,
): string {
  if (settingsModelType === provider) return 'settings modelType'
  const switchName = PROVIDER_SWITCH_ENV[provider]
  return switchName ? envSource(switchName) : 'built-in default'
}

export function describeModelSource(choice: {
  flagModel?: string
  provider: string
  env: Record<string, string | undefined>
  settingsModel?: string
  envSource: (name: string) => string
}): string {
  if (choice.flagModel) return 'flag --model'
  if (choice.env.ANTHROPIC_MODEL) return choice.envSource('ANTHROPIC_MODEL')
  if (choice.settingsModel) return 'settings model'
  const providerEnv = PROVIDER_MODEL_ENV[choice.provider]
  if (providerEnv && choice.env[providerEnv])
    return choice.envSource(providerEnv)
  return 'built-in default'
}

export function describePromptStyle(
  lean: LeanInputs,
): SetupReport['promptStyle'] {
  const style = chooseLeanMode(lean) ? 'lean' : 'full'
  if (lean.provider !== 'openai')
    return {
      style,
      reason: `provider ${lean.provider} always gets the full prompt`,
    }
  if (lean.signedIn)
    return { style, reason: 'signed in with an account (OPENAI_AUTH_MODE)' }
  if (lean.override === 'lean' || lean.override === 'full')
    return { style, reason: `CCZ_PROMPT=${lean.override} override` }
  if (lean.serverSetting)
    return {
      style,
      reason: `server profile sets prompt to ${lean.serverSetting}`,
    }
  if (lean.profileStyle)
    return {
      style,
      reason: `model profile chooses ${lean.profileStyle}`,
    }
  const model = lean.model || 'none'
  return {
    style,
    reason: isOpenModel(lean.model ?? '')
      ? `OPENAI_MODEL ${model} matches an open model name`
      : `OPENAI_MODEL ${model} does not match an open model name`,
  }
}

function sectionName(text: string, index: number): string {
  const firstLine = text
    .split('\n')
    .find(line => line.trim())
    ?.trim()
  if (!firstLine) return `section ${index + 1}`
  const heading = firstLine.replace(/^#+\s*/, '')
  return heading.length > SECTION_NAME_MAX_CHARS
    ? `${heading.slice(0, SECTION_NAME_MAX_CHARS)}...`
    : heading
}

function toolChars(tool: ToolDefinition): number {
  return (
    tool.description.length + (JSON.stringify(tool.schema ?? null) ?? '').length
  )
}

function totalChars(items: Sized[]): number {
  return items.reduce((sum, item) => sum + item.chars, 0)
}

export function buildSetupReport(input: SetupInput): SetupReport {
  const sections = input.systemPrompt.map((text, index) => ({
    name: sectionName(text, index),
    chars: text.length,
  }))
  const tools = input.loadedTools
    .map(tool => ({ name: tool.name, chars: toolChars(tool) }))
    .sort((a, b) => b.chars - a.chars || a.name.localeCompare(b.name))
  const toolText = input.loadedTools
    .map(tool => tool.description + JSON.stringify(tool.schema ?? null))
    .join('')
  return {
    provider: {
      name: input.provider.value,
      source: input.provider.source,
      host: hostOnly(input.serverUrl),
    },
    model: { name: input.model.value, source: input.model.source },
    promptStyle: describePromptStyle(input.lean),
    systemPrompt: {
      chars: totalChars(sections),
      estimatedTokens: input.estimateTokens(input.systemPrompt.join('')),
      sections,
    },
    loadedTools: {
      count: tools.length,
      chars: totalChars(tools),
      estimatedTokens: input.estimateTokens(toolText),
      tools,
    },
    deferredTools: {
      count: input.deferredToolNames.length,
      names: [...input.deferredToolNames].sort(),
    },
    contextWindow: input.contextWindow,
    outputLimit: input.outputLimit,
    effort: input.effort,
    modelProfile: input.modelProfile ?? null,
  }
}

function sizedLines(items: Sized[]): string[] {
  const width = Math.max(0, ...items.map(item => String(item.chars).length))
  return items.map(
    item => `  ${String(item.chars).padStart(width)}  ${item.name}`,
  )
}

export function formatSetupReport(report: SetupReport): string {
  const { provider, model, promptStyle, systemPrompt, loadedTools } = report
  return [
    `Provider: ${provider.name} (${provider.source})`,
    `Server host: ${provider.host ?? 'default for this provider'}`,
    `Model: ${model.name} (${model.source})`,
    `Prompt style: ${promptStyle.style} (${promptStyle.reason})`,
    `Context window: ${report.contextWindow.value} tokens (${report.contextWindow.source})`,
    `Output limit: ${report.outputLimit.value} tokens (${report.outputLimit.source})`,
    `Effort: ${report.effort.value ?? 'not sent'} (${report.effort.source})`,
    '',
    `System prompt: ${systemPrompt.chars} characters, about ${systemPrompt.estimatedTokens} tokens, ${systemPrompt.sections.length} sections`,
    ...sizedLines(systemPrompt.sections),
    '',
    `Tools loaded at start: ${loadedTools.count}, ${loadedTools.chars} characters, about ${loadedTools.estimatedTokens} tokens`,
    ...sizedLines(loadedTools.tools),
    '',
    `Deferred tools (found through tool search): ${report.deferredTools.count}`,
    ...(report.deferredTools.count
      ? [`  ${report.deferredTools.names.join(', ')}`]
      : []),
    '',
    ...formatModelProfile(report.modelProfile),
  ].join('\n')
}
