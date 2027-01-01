import type { PermissionMode } from 'src/types/permissions.js'

const SOURCES_THE_USER_CONTROLS = new Set([
  'built-in',
  'userSettings',
  'flagSettings',
  'policySettings',
])

const PERMISSIVENESS: Record<PermissionMode, number> = {
  plan: 0,
  dontAsk: 1,
  default: 2,
  bubble: 2,
  acceptEdits: 3,
  auto: 4,
  bypassPermissions: 5,
}

export type AgentPermissionModeChoice = {
  agentMode: PermissionMode | undefined
  agentSource: string
  parentMode: PermissionMode
  classifierEnabled: boolean
}

export function isLooserThan(
  mode: PermissionMode,
  reference: PermissionMode,
): boolean {
  return PERMISSIVENESS[mode] > PERMISSIVENESS[reference]
}

export function resolveAgentPermissionMode(
  choice: AgentPermissionModeChoice,
): PermissionMode | undefined {
  const { agentMode, agentSource, parentMode, classifierEnabled } = choice
  if (!agentMode) return undefined
  if (parentMode === 'bypassPermissions' || parentMode === 'acceptEdits') {
    return undefined
  }
  if (classifierEnabled && parentMode === 'auto') return undefined
  const userControlsSource = SOURCES_THE_USER_CONTROLS.has(agentSource)
  if (!userControlsSource && isLooserThan(agentMode, parentMode)) {
    return undefined
  }
  return agentMode
}
