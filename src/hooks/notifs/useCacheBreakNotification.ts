import { connectionChanged } from 'src/utils/model/connections.js'
import { useEffect } from 'react'
import { useNotifications } from 'src/context/notifications.js'
import { cacheBreakSignal } from 'src/services/api/promptCacheBreakDetection.js'
import { formatNumber } from 'src/utils/format.js'

export function cacheBreakText(reason: string, tokens: number): string {
  return `Prompt cache went cold (${reason}) · ${formatNumber(tokens)} tokens re-sent at full price`
}

export function useCacheBreakNotification(): void {
  const { addNotification } = useNotifications()
  useEffect(
    () =>
      connectionChanged.subscribe(text =>
        addNotification({
          key: 'provider-fallback',
          color: 'warning',
          priority: 'immediate',
          text,
          timeoutMs: 15_000,
        }),
      ),
    [addNotification],
  )
  useEffect(
    () =>
      cacheBreakSignal.subscribe((reason, tokens) =>
        addNotification({
          key: 'prompt-cache-break',
          color: 'warning',
          priority: 'low',
          text: cacheBreakText(reason, tokens),
          timeoutMs: 8000,
        }),
      ),
    [addNotification],
  )
}
