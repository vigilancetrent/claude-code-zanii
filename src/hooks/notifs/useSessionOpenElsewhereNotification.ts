import { useEffect } from 'react'
import {
  getIsRemoteMode,
  getSessionId,
  onSessionSwitch,
} from '../../bootstrap/state.js'
import { useNotifications } from '../../context/notifications.js'
import { findOtherWindowWithSession } from '../../utils/concurrentSessions.js'
import { logError } from '../../utils/log.js'

const SESSION_OPEN_ELSEWHERE_MESSAGE =
  'This conversation is open in another window. Edits from both may conflict.'

export function useSessionOpenElsewhereNotification(): void {
  const { addNotification } = useNotifications()

  useEffect(() => {
    if (getIsRemoteMode()) return
    const check = (sessionId: string) => {
      void findOtherWindowWithSession(sessionId)
        .then(otherPid => {
          if (otherPid === undefined) return
          addNotification({
            key: 'session-open-elsewhere',
            text: SESSION_OPEN_ELSEWHERE_MESSAGE,
            color: 'warning',
            priority: 'high',
            timeoutMs: 15000,
          })
        })
        .catch(logError)
    }
    check(getSessionId())
    return onSessionSwitch(check)
  }, [addNotification])
}
