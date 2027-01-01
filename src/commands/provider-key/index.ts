import type { Command } from '../../commands.js'

export default {
  type: 'local-jsx',
  name: 'provider-key',
  description:
    'Type the key of a saved server with hidden input, so it stays out of the prompt line and history',
  argumentHint: '<saved server name>',
  load: () => import('./providerKey.js'),
} satisfies Command
