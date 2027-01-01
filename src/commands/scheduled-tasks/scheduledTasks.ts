import type { LocalCommandCall } from '../../types/command.js'
import {
  approveCronTasks,
  CRON_APPROVAL_COMMAND,
  describeCronTasks,
  isCronTaskListApproved,
} from '../../utils/cronTaskApproval.js'
import { readCronTasks } from '../../utils/cronTasks.js'

const APPROVE_ARGUMENT = 'approve'

export const call: LocalCommandCall = async args => {
  const tasks = await readCronTasks()
  if (tasks.length === 0) {
    return {
      type: 'text',
      value: 'This project has no tasks in .claude/scheduled_tasks.json.',
    }
  }
  const listing = describeCronTasks(tasks).join('\n')
  const argument = args.trim().toLowerCase()
  if (argument === APPROVE_ARGUMENT) {
    await approveCronTasks(tasks)
    return {
      type: 'text',
      value: `Approved ${tasks.length} scheduled task(s) for this project. They run until the file changes outside ccz.\n${listing}`,
    }
  }
  if (argument !== '') {
    return {
      type: 'text',
      value: `Unknown argument. Use ${CRON_APPROVAL_COMMAND}, or no argument to list the tasks.`,
    }
  }
  const approved = await isCronTaskListApproved(tasks)
  const status = approved
    ? 'These scheduled tasks are approved and will run.'
    : `These scheduled tasks are not approved and will not run. Run ${CRON_APPROVAL_COMMAND} to allow them.`
  return { type: 'text', value: `${status}\n${listing}` }
}
