import type { Command } from '../../commands.js'

const metrics: Command = {
  description:
    'Show what the models and tools did: tokens, failed tool calls, turn times and turn verdicts',
  name: 'metrics',
  argumentHint: '[days] [all]',
  type: 'local',
  supportsNonInteractive: true,
  load: () => import('./metrics.js'),
}

export default metrics
