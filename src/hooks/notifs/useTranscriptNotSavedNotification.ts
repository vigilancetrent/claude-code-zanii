import { useEffect } from 'react'
import { useNotifications } from 'src/context/notifications.js'
import { transcriptNotSavedSignal } from 'src/utils/transcriptWriteQueue.js'

export function useTranscriptNotSavedNotification(): void {
  const { addNotification } = useNotifications()
  useEffect(
    () =>
      transcriptNotSavedSignal.subscribe(text =>
        addNotification({
          key: 'transcript-not-saved',
          color: 'error',
          priority: 'immediate',
          text,
          timeoutMs: 60_000,
        }),
      ),
    [addNotification],
  )
}
