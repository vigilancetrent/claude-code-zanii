import type { PromptInputMode } from '../types/textInputTypes.js'
import type { HistoryEntry } from '../utils/config.js'

export type HistoryNavigationSnapshot = {
  index: number
  draft: (HistoryEntry & { mode?: PromptInputMode }) | undefined
  cache: HistoryEntry[]
  cacheModeFilter: PromptInputMode | undefined
  initialModeFilter: PromptInputMode | undefined
}

let savedSnapshot: HistoryNavigationSnapshot | undefined

export function saveHistoryNavigation(
  snapshot: HistoryNavigationSnapshot,
): void {
  savedSnapshot = snapshot.index > 0 ? snapshot : undefined
}

export function takeHistoryNavigation(): HistoryNavigationSnapshot | undefined {
  const snapshot = savedSnapshot
  savedSnapshot = undefined
  return snapshot
}
