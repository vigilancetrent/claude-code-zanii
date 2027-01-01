import type { Command } from '../../commands.js'

export default {
  type: 'local',
  name: 'model-price',
  supportsNonInteractive: true,
  description:
    'Set the price of the current model in US dollars per million tokens, so cost and the cost limit work',
  argumentHint: '<input per million> <output per million>',
  load: () => import('./modelPrice.js'),
} satisfies Command
