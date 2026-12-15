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
