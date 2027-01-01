import {
  OUTPUT_FILE_TAG,
  STATUS_TAG,
  SUMMARY_TAG,
  TASK_ID_TAG,
  TASK_NOTIFICATION_TAG,
  TOOL_USE_ID_TAG,
} from '../../constants/xml.js'
import type { TaskContext, TaskHandle } from '../../Task.js'
import type { AgentId } from '../../types/ids.js'
import { tailFile } from '../../utils/fsOperations.js'
import { logError } from '../../utils/log.js'
import { enqueuePendingNotification } from '../../utils/messageQueueManager.js'
import { exec } from '../../utils/Shell.js'
import { getTaskOutputPath } from '../../utils/task/diskOutput.js'
import { updateTaskState } from '../../utils/task/framework.js'
import { escapeXml } from '../../utils/xml.js'
import { killTask } from './killShellTasks.js'
import { spawnShellTask } from './LocalShellTask.js'
import {
  createMonitorEventBatcher,
  MONITOR_MAX_EVENTS_PER_WINDOW,
  MONITOR_RATE_WINDOW_MS,
  type MonitorEventBatch,
} from './monitorEventBatcher.js'

export const MONITOR_DEFAULT_TIMEOUT_MS = 300_000
export const MONITOR_MAX_TIMEOUT_MS = 1_800_000
export const MONITOR_MIN_TIMEOUT_MS = 1_000

const MS_PER_SECOND = 1_000
const FAILURE_TAIL_BYTES = 1_024

export type MonitorSpawnInput = {
  command: string
  description: string
  timeoutMs?: number
  toolUseId?: string
  agentId?: AgentId
}

export type MonitorNotificationInput = {
  taskId: string
  toolUseId?: string
  summary: string
  status?: 'killed'
  batch?: MonitorEventBatch
}

export function resolveMonitorTimeoutMs(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return MONITOR_DEFAULT_TIMEOUT_MS
  }
  return Math.min(
    MONITOR_MAX_TIMEOUT_MS,
    Math.max(MONITOR_MIN_TIMEOUT_MS, Math.floor(requested)),
  )
}

export function buildMonitorNotification(
  input: MonitorNotificationInput,
): string {
  const outputPath = getTaskOutputPath(input.taskId)
  const toolUseIdLine = input.toolUseId
    ? `\n<${TOOL_USE_ID_TAG}>${input.toolUseId}</${TOOL_USE_ID_TAG}>`
    : ''
  const statusLine = input.status
    ? `\n<${STATUS_TAG}>${input.status}</${STATUS_TAG}>`
    : ''
  const header = `<${TASK_NOTIFICATION_TAG}>
<${TASK_ID_TAG}>${input.taskId}</${TASK_ID_TAG}>${toolUseIdLine}
<${OUTPUT_FILE_TAG}>${outputPath}</${OUTPUT_FILE_TAG}>${statusLine}
<${SUMMARY_TAG}>${escapeXml(input.summary)}</${SUMMARY_TAG}>
</${TASK_NOTIFICATION_TAG}>`
  if (!input.batch) return header
  const lines = input.batch.lines.map(line => escapeXml(line))
  if (input.batch.droppedLineCount > 0) {
    lines.push(
      `[${input.batch.droppedLineCount} more lines not shown, read the output file]`,
    )
  }
  return `${header}\n${lines.join('\n')}`
}

export async function spawnMonitorTask(
  input: MonitorSpawnInput,
  context: TaskContext,
): Promise<TaskHandle> {
  const { command, description, toolUseId, agentId } = input
  const { setAppState } = context
  const timeoutMs = resolveMonitorTimeoutMs(input.timeoutMs)
  let taskId: string | undefined
  let earlyBatches: MonitorEventBatch[] = []
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined

  function notify(
    notification: Omit<MonitorNotificationInput, 'taskId'>,
  ): void {
    if (taskId === undefined) return
    enqueuePendingNotification({
      value: buildMonitorNotification({ ...notification, taskId, toolUseId }),
      mode: 'task-notification',
      priority: 'next',
      agentId,
    })
  }

  function deliverBatch(batch: MonitorEventBatch): void {
    if (taskId === undefined) {
      earlyBatches.push(batch)
      return
    }
    notify({ summary: `Monitor event: "${description}"`, batch })
  }

  function stopMonitor(reason: string): void {
    batcher.stop()
    clearTimeout(timeoutTimer)
    if (taskId === undefined) return
    let isFirstFinalNotice = false
    updateTaskState(taskId, setAppState, task => {
      if (task.notified) return task
      isFirstFinalNotice = true
      return { ...task, notified: true }
    })
    if (isFirstFinalNotice) {
      const events = batcher.eventCount()
      notify({
        status: 'killed',
        summary: `Monitor "${description}" ${reason} (${events} ${events === 1 ? 'event' : 'events'} delivered)`,
      })
    }
    killTask(taskId, setAppState)
  }

  function reportFailureOutput(): Promise<void> | undefined {
    if (taskId === undefined) return undefined
    return tailFile(getTaskOutputPath(taskId), FAILURE_TAIL_BYTES).then(
      ({ content }) => {
        const lines = content.trimEnd().split('\n').filter(Boolean)
        if (lines.length === 0) return
        notify({
          summary: `Monitor "${description}" last output before it failed`,
          batch: { lines, droppedLineCount: 0 },
        })
      },
      error => logError(error),
    )
  }

  const batcher = createMonitorEventBatcher({
    onBatch: deliverBatch,
    onFlood: () =>
      stopMonitor(
        `stopped: more than ${MONITOR_MAX_EVENTS_PER_WINDOW} events in ${MONITOR_RATE_WINDOW_MS / MS_PER_SECOND} seconds. Restart it with a tighter filter`,
      ),
  })

  const shellCommand = await exec(
    command,
    context.abortController.signal,
    'bash',
    { onStdout: chunk => batcher.push(chunk) },
  )

  const handle = await spawnShellTask(
    {
      command,
      description,
      shellCommand,
      toolUseId,
      agentId,
      kind: 'monitor',
      onExit: ({ killed, code }) => {
        clearTimeout(timeoutTimer)
        if (!killed) batcher.flushRemaining()
        batcher.stop()
        if (!killed && code !== 0) return reportFailureOutput()
      },
    },
    context,
  )

  taskId = handle.taskId
  for (const batch of earlyBatches) deliverBatch(batch)
  earlyBatches = []

  timeoutTimer = setTimeout(
    () =>
      stopMonitor(
        `expired after ${Math.round(timeoutMs / MS_PER_SECOND)} seconds. Start it again if the watch is still needed`,
      ),
    timeoutMs,
  )
  timeoutTimer.unref?.()

  return handle
}
