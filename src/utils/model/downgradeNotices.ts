import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import { logForDebugging } from '../debug.js'
import { createSignal } from '../signal.js'

export type DowngradeKind =
  | 'thinking_cut'
  | 'parameter_dropped'
  | 'images_dropped'
  | 'effort_not_sent'

export type Downgrade = {
  kind: DowngradeKind
  model: string
  lowered: string
  reason: string
}

export const downgradeNoticed = createSignal<[string, Downgrade]>()

const recorded: Downgrade[] = []
const noticed = new Set<string>()

export function downgradeNoticeText(downgrade: Downgrade): string {
  return `${downgrade.model}: ${downgrade.lowered} (${downgrade.reason})`
}

export function recordDowngrade(downgrade: Downgrade): boolean {
  recorded.push(downgrade)
  logForDebugging(`[downgrade] ${downgradeNoticeText(downgrade)}`)
  const key = `${downgrade.kind}\n${downgrade.model}`
  if (noticed.has(key)) return false
  noticed.add(key)
  return true
}

export function noticeDowngrade(
  downgrade: Downgrade,
  isPrintMode: boolean = getIsNonInteractiveSession(),
): void {
  if (!recordDowngrade(downgrade)) return
  const text = downgradeNoticeText(downgrade)
  if (isPrintMode) {
    process.stderr.write(`${text}\n`)
    return
  }
  downgradeNoticed.emit(text, downgrade)
}

export function getRecordedDowngrades(): readonly Downgrade[] {
  return recorded
}

export function _resetDowngradesForTests(): void {
  recorded.length = 0
  noticed.clear()
}
