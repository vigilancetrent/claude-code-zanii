import type { Command } from '../../commands.js'

export default {
  type: 'local',
  name: 'connect',
  description: 'Show Zanii Connect status and linked accounts',
  supportsNonInteractive: true,
  load: () => import('./connect.js'),
} satisfies Command
