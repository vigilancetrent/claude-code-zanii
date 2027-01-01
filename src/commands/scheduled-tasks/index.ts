import type { Command } from '../../commands.js'
import { CRON_APPROVAL_COMMAND_NAME } from '../../utils/cronTaskApproval.js'

export default {
  type: 'local',
  name: CRON_APPROVAL_COMMAND_NAME,
  supportsNonInteractive: true,
  description:
    'Show the scheduled tasks stored in this project and approve them to run',
  argumentHint: '[approve]',
  load: () => import('./scheduledTasks.js'),
} satisfies Command
