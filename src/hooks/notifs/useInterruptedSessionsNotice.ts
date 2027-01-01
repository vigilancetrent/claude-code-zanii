import { useEffect, useRef } from 'react'
import { onSessionSwitch } from '../../bootstrap/state.js'
import { formatInterruptedNotice } from '../../utils/interruptedSessions/interruptedSessions.js'
import {
  findInterruptedSessions,
  forgetInterruptedMarkerOf,
  isInterruptedSessionTrackingEnabled,
} from '../../utils/interruptedSessions/sessionTurnMarker.js'
import { logError } from '../../utils/log.js'

export function useInterruptedSessionsNotice(
  showNotice: (text: string) => void,
): void {
  const showNoticeRef = useRef(showNotice)
  showNoticeRef.current = showNotice

  useEffect(() => {
    if (!isInterruptedSessionTrackingEnabled()) return
    void findInterruptedSessions()
      .then(sessions => {
        const notice = formatInterruptedNotice(sessions, Date.now())
        if (notice !== null) showNoticeRef.current(notice)
      })
      .catch(logError)
    return onSessionSwitch(sessionId => {
      void forgetInterruptedMarkerOf(sessionId).catch(logError)
    })
  }, [])
}
