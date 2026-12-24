import type { SuggestionItem } from '../../components/PromptInput/PromptInputFooterSuggestions.js'
import { getSelectableEffortLevels } from '../effort.js'
import { MODEL_ALIASES } from '../model/aliases.js'
import { getMainLoopModel } from '../model/model.js'
import { getModelOptions } from '../model/modelOptions.js'

export const ARGUMENT_COMPLETION_COMMANDS = ['model', 'effort'] as const

export function matchArgumentCandidates(
  candidates: readonly string[],
  partial: string,
): string[] {
  const needle = partial.trim().toLowerCase()
  const seen = new Set<string>()
  return candidates.filter(candidate => {
    const key = candidate.toLowerCase()
    if (seen.has(key) || !key.startsWith(needle)) return false
    seen.add(key)
    return true
  })
}

export function getEffortArgumentCandidates(model: string): string[] {
  return [...getSelectableEffortLevels(model), 'auto']
}

export function getModelArgumentCandidates(): string[] {
  const optionValues = getModelOptions().flatMap(option =>
    typeof option.value === 'string' ? [option.value] : [],
  )
  return [...MODEL_ALIASES, ...optionValues]
}

export function getCommandArgumentCompletions(
  commandName: string,
  args: string,
): SuggestionItem[] {
  const trimmed = args.trim()
  if (!trimmed || /\s/.test(trimmed)) return []
  let candidates: string[]
  if (commandName === 'effort') {
    candidates = getEffortArgumentCandidates(getMainLoopModel())
  } else if (commandName === 'model') {
    candidates = getModelArgumentCandidates()
  } else {
    return []
  }
  return matchArgumentCandidates(candidates, args).map(value => ({
    id: `command-arg-${commandName}-${value}`,
    displayText: value,
    metadata: { commandName, value },
  }))
}

export function buildCommandArgumentInput(suggestion: SuggestionItem): string {
  const metadata = suggestion.metadata as
    | { commandName: string; value: string }
    | undefined
  if (!metadata) return suggestion.displayText
  return `/${metadata.commandName} ${metadata.value}`
}
