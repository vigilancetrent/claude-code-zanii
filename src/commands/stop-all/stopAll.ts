import {
  getSessionCronTasks,
  removeSessionCronTasks,
} from '../../bootstrap/state.js'
import type { SetAppState } from '../../Task.js'
import { getTaskByType } from '../../tasks.js'
import { InProcessTeammateTask } from '../../tasks/InProcessTeammateTask/InProcessTeammateTask.js'
import type {
  LocalJSXCommandContext,
  LocalJSXCommandOnDone,
} from '../../types/command.js'
import { logError } from '../../utils/log.js'
import { getInteractiveHost } from '../../utils/sessionLimits/interactiveHost.js'
import {
  buildStopAllPlan,
  formatStopAllReport,
  type StopAllOutcome,
  type StopTarget,
} from './stopAllPlan.js'

async function killTarget(
  target: StopTarget,
  setAppState: SetAppState,
): Promise<void> {
  if (target.taskType === InProcessTeammateTask.type) {
    await InProcessTeammateTask.kill(target.taskId, setAppState)
    return
  }
  const task = getTaskByType(
    target.taskType as Parameters<typeof getTaskByType>[0],
  )
  if (!task)
    throw new Error(`No stop function for task type ${target.taskType}`)
  await task.kill(target.taskId, setAppState)
}

export async function stopEverything(
  context: Pick<LocalJSXCommandContext, 'getAppState' | 'setAppState'>,
): Promise<StopAllOutcome> {
  const turnCancelled = getInteractiveHost()?.cancelCurrentTurn() ?? false
  const plan = buildStopAllPlan(
    context.getAppState().tasks ?? {},
    getSessionCronTasks().map(task => task.id),
  )
  const stopped: StopTarget[] = []
  const failed: StopTarget[] = []
  for (const target of plan.targets) {
    try {
      await killTarget(target, context.setAppState)
      stopped.push(target)
    } catch (error) {
      logError(error)
      failed.push(target)
    }
  }
  return {
    turnCancelled,
    stopped,
    failed,
    scheduledTasksRemoved: removeSessionCronTasks(plan.scheduledTaskIds),
    cloudSessionsLeftRunning: plan.cloudSessionsLeftRunning,
  }
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: LocalJSXCommandContext,
): Promise<null> {
  const outcome = await stopEverything(context)
  onDone(formatStopAllReport(outcome), { display: 'system' })
  return null
}
