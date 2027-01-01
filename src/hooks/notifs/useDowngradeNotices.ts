import { useEffect } from 'react'
import { useNotifications } from 'src/context/notifications.js'
import { downgradeNoticed } from 'src/utils/model/downgradeNotices.js'

const DOWNGRADE_NOTICE_TIMEOUT_MS = 20_000

export function useDowngradeNotices(): void {
  const { addNotification } = useNotifications()
  useEffect(
    () =>
      downgradeNoticed.subscribe((text, downgrade) =>
        addNotification({
          key: `model-downgrade-${downgrade.kind}-${downgrade.model}`,
          color: 'warning',
          priority: 'high',
          text,
          timeoutMs: DOWNGRADE_NOTICE_TIMEOUT_MS,
        }),
      ),
    [addNotification],
  )
}
