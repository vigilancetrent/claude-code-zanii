import { DEFAULT_BINDINGS } from './defaultBindings.js'
import { KEYBINDING_ACTIONS } from './schema.js'
import type { KeybindingBlock } from './types.js'

export const ACTION_ALIASES: Readonly<Record<string, string>> = {
  'chat:increaseEffort': 'chat:effortUp',
  'chat:decreaseEffort': 'chat:effortDown',
  'effortSlider:increaseEffort': 'effortPanel:increase',
  'effortSlider:decreaseEffort': 'effortPanel:decrease',
}

export const CONTEXT_ALIASES: Readonly<Record<string, string>> = {
  EffortSlider: 'EffortPanel',
}

const ACTIONS_HANDLED_OUTSIDE_SCHEMA = [
  'scroll:lineUp',
  'scroll:lineDown',
  'scroll:pageUp',
  'scroll:pageDown',
  'scroll:top',
  'scroll:bottom',
  'scroll:halfPageUp',
  'scroll:halfPageDown',
  'scroll:fullPageUp',
  'scroll:fullPageDown',
  'selection:copy',
  'messageActions:prev',
  'messageActions:next',
  'messageActions:top',
  'messageActions:bottom',
  'messageActions:prevUser',
  'messageActions:nextUser',
  'messageActions:escape',
  'messageActions:ctrlc',
  'messageActions:enter',
  'messageActions:c',
  'messageActions:p',
]

const COMMAND_ACTION_PREFIX = 'command:'

const MODIFIER_NAMES = new Set([
  'ctrl',
  'control',
  'alt',
  'opt',
  'option',
  'shift',
  'meta',
  'cmd',
  'command',
  'super',
  'win',
])

const SPACE_NEXT_TO_PLUS = /\s\+|\+\s/

let knownActions: Set<string> | null = null

function getKnownActions(): Set<string> {
  if (knownActions) return knownActions
  const defaultActions = DEFAULT_BINDINGS.flatMap(block =>
    Object.values(block.bindings).filter(
      (action): action is string => action !== null,
    ),
  )
  knownActions = new Set([
    ...KEYBINDING_ACTIONS,
    ...ACTIONS_HANDLED_OUTSIDE_SCHEMA,
    ...defaultActions,
  ])
  return knownActions
}

export function resolveActionAlias(action: string): string {
  return ACTION_ALIASES[action] ?? action
}

export function resolveContextAlias(context: string): string {
  return CONTEXT_ALIASES[context] ?? context
}

export function isKnownAction(action: string): boolean {
  if (action.startsWith(COMMAND_ACTION_PREFIX)) return true
  return getKnownActions().has(resolveActionAlias(action))
}

export type KeystrokeProblem = { message: string; suggestion: string }

function findMisspelledModifier(step: string): string | null {
  const keyParts = step
    .split('+')
    .filter(part => part !== '' && !MODIFIER_NAMES.has(part.toLowerCase()))
  return keyParts.length > 1 ? (keyParts[0] ?? null) : null
}

export function findKeystrokeProblem(key: string): KeystrokeProblem | null {
  if (SPACE_NEXT_TO_PLUS.test(key)) {
    return {
      message: `Space next to "+" in "${key}"`,
      suggestion:
        'Write "ctrl+k" with no spaces. A space separates the steps of a chord.',
    }
  }
  for (const step of key.trim().split(/\s+/)) {
    const misspelled = findMisspelledModifier(step)
    if (misspelled) {
      return {
        message: `Unknown modifier "${misspelled}" in "${key}". The binding is ignored.`,
        suggestion: `Valid modifiers: ${[...MODIFIER_NAMES].join(', ')}`,
      }
    }
  }
  return null
}

export function toEffectiveUserBlocks(
  blocks: KeybindingBlock[],
): KeybindingBlock[] {
  return blocks.map(block => {
    const bindings: Record<string, string | null> = {}
    for (const [key, action] of Object.entries(block.bindings)) {
      if (findKeystrokeProblem(key)) continue
      if (typeof action === 'string' && !isKnownAction(action)) continue
      bindings[key] =
        typeof action === 'string' ? resolveActionAlias(action) : action
    }
    return { context: resolveContextAlias(block.context), bindings }
  })
}
