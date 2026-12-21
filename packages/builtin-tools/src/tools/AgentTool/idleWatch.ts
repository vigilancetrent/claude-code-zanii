import { recordHarnessEvent } from 'src/utils/harnessEvents.js'
import { getSettings_DEPRECATED } from 'src/utils/settings/settings.js'

const DEFAULT_IDLE_MINUTES = 30

export function watchForIdleAgent(
  controller: AbortController | undefined,
  agentType: string,
  idleMs = (getSettings_DEPRECATED()?.agentIdleMinutes ??
    DEFAULT_IDLE_MINUTES) * 60_000,
): { active: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => clearTimeout(timer)
  const active = () => {
    stop()
    if (!controller || !idleMs) return
    timer = setTimeout(() => {
      recordHarnessEvent('agent_idle_stop', agentType)
      controller.abort(
        new Error(
          `${agentType} was stopped after a long time without activity`,
        ),
      )
    }, idleMs)
    timer.unref?.()
  }
  active()
  return { active, stop }
}
