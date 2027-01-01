export const STOP_KINDS = [
  'helper agent',
  'workflow',
  'background shell task',
  'monitor',
] as const

export type StopKind = (typeof STOP_KINDS)[number]

export type StoppableTask = {
  type: string
  status: string
  kind?: string
}

export type StopTarget = { taskId: string; taskType: string; kind: StopKind }

export type StopAllPlan = {
  targets: StopTarget[]
  scheduledTaskIds: string[]
  cloudSessionsLeftRunning: number
}

export type StopAllOutcome = {
  turnCancelled: boolean
  stopped: StopTarget[]
  failed: StopTarget[]
  scheduledTasksRemoved: number
  cloudSessionsLeftRunning: number
}

const HELPER_AGENT_TYPES: ReadonlySet<string> = new Set([
  'local_agent',
  'in_process_teammate',
  'dream',
])
const CLOUD_SESSION_TYPE = 'remote_agent'
const RUNNING = 'running'

function stopKindOf(task: StoppableTask): StopKind | null {
  if (HELPER_AGENT_TYPES.has(task.type)) return 'helper agent'
  if (task.type === 'local_workflow') return 'workflow'
  if (task.type === 'monitor_mcp') return 'monitor'
  if (task.type === 'local_bash') {
    return task.kind === 'monitor' ? 'monitor' : 'background shell task'
  }
  return null
}

export function buildStopAllPlan(
  tasks: Readonly<Record<string, StoppableTask>>,
  sessionScheduledTaskIds: readonly string[],
): StopAllPlan {
  const targets: StopTarget[] = []
  let cloudSessionsLeftRunning = 0
  for (const [taskId, task] of Object.entries(tasks)) {
    if (task.status !== RUNNING) continue
    if (task.type === CLOUD_SESSION_TYPE) {
      cloudSessionsLeftRunning += 1
      continue
    }
    const kind = stopKindOf(task)
    if (kind) targets.push({ taskId, taskType: task.type, kind })
  }
  return {
    targets,
    scheduledTaskIds: [...sessionScheduledTaskIds],
    cloudSessionsLeftRunning,
  }
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function formatStopAllReport(outcome: StopAllOutcome): string {
  const lines: string[] = []
  if (outcome.turnCancelled) lines.push('the current turn')
  for (const kind of STOP_KINDS) {
    const count = outcome.stopped.filter(t => t.kind === kind).length
    if (count > 0) lines.push(pluralize(count, kind))
  }
  if (outcome.scheduledTasksRemoved > 0) {
    lines.push(pluralize(outcome.scheduledTasksRemoved, 'scheduled task'))
  }
  const report = [
    lines.length > 0
      ? `Stopped: ${lines.join(', ')}.`
      : 'Nothing was running in this session.',
  ]
  if (outcome.failed.length > 0) {
    report.push(
      `Could not stop ${pluralize(outcome.failed.length, 'task')}: ${outcome.failed.map(t => t.taskId).join(', ')}. Open /tasks to stop them by hand.`,
    )
  }
  if (outcome.cloudSessionsLeftRunning > 0) {
    report.push(
      `Left running: ${pluralize(outcome.cloudSessionsLeftRunning, 'cloud session')}. Stop them from /tasks.`,
    )
  }
  return report.join('\n')
}
