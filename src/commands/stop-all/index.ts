import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'stop-all',
  description:
    'Stop the current turn and every helper agent, workflow, background shell task, monitor and scheduled task of this session',
  immediate: true,
  load: () => import('./stopAll.js'),
} satisfies Command
