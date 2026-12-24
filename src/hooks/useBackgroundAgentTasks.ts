import { useMemo } from 'react'
import type { AppState } from '../state/AppState.js'
import { useAppState } from '../state/AppState.js'
import {
  isAgentPanelEnabled,
  isLocalAgentTask,
  type LocalAgentTaskState,
} from '../tasks/LocalAgentTask/LocalAgentTask.js'

export function selectBackgroundAgentTasks(
  tasks: AppState['tasks'],
  now: number,
  agentPanelEnabled: boolean,
): LocalAgentTaskState[] {
  if (agentPanelEnabled) return []
  return Object.values(tasks)
    .filter(isLocalAgentTask)
    .filter(t => t.agentType !== 'main-session')
    .filter(t => t.isBackgrounded !== false)
    .filter(t => t.evictAfter === undefined || t.evictAfter > now)
    .sort((a, b) => a.startTime - b.startTime)
}

export function useBackgroundAgentTasks(): LocalAgentTaskState[] {
  const tasks = useAppState(s => s.tasks)
  return useMemo(
    () => selectBackgroundAgentTasks(tasks, Date.now(), isAgentPanelEnabled()),
    [tasks],
  )
}
