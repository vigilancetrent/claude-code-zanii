import type { Command } from '../../commands.js'

export default {
  type: 'local',
  name: 'harness',
  description:
    'Show the harness settings with their values and defaults, and set or reset one',
  argumentHint: '[set <name> <value>|reset <name>]',
  supportsNonInteractive: true,
  load: () => import('./harness.js'),
} satisfies Command
