export const FINISHED_AGENT_HISTORY_LIMIT = 50

export type FinishedAgentStatus = 'completed' | 'failed' | 'stopped'

export type FinishedAgentEntry = {
  id: string
  agentId: string
  label: string
  status: FinishedAgentStatus
  startTime: number
  endTime: number
}

type FinishedTaskSnapshot = {
  id: string
  type: string
  status: string
  description: string
  startTime: number
  endTime?: number
  agentId?: string
  agentType?: string
}

const STATUS_BY_TASK_STATUS: Record<string, FinishedAgentStatus> = {
  completed: 'completed',
  failed: 'failed',
  killed: 'stopped',
}

export function toFinishedAgentEntry(
  task: FinishedTaskSnapshot,
  now: number,
): FinishedAgentEntry | null {
  const status = STATUS_BY_TASK_STATUS[task.status]
  if (task.type !== 'local_agent' || !status) return null
  const agentName = task.agentType ?? 'agent'
  return {
    id: task.id,
    agentId: task.agentId ?? task.id,
    label: task.description ? `${agentName}: ${task.description}` : agentName,
    status,
    startTime: task.startTime,
    endTime: task.endTime ?? now,
  }
}

export function appendFinishedAgent(
  history: readonly FinishedAgentEntry[],
  entry: FinishedAgentEntry,
  limit: number = FINISHED_AGENT_HISTORY_LIMIT,
): FinishedAgentEntry[] {
  const withoutDuplicate = history.filter(existing => existing.id !== entry.id)
  return [entry, ...withoutDuplicate].slice(0, limit)
}

let sessionHistory: FinishedAgentEntry[] = []

export function recordFinishedAgentTask(task: FinishedTaskSnapshot): void {
  const entry = toFinishedAgentEntry(task, Date.now())
  if (entry) sessionHistory = appendFinishedAgent(sessionHistory, entry)
}

export function getFinishedAgentHistory(): readonly FinishedAgentEntry[] {
  return sessionHistory
}
