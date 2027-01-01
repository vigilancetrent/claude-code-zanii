import type { Command } from '../../commands.js'

const scrollSpeed = {
  type: 'local',
  name: 'scroll-speed',
  description:
    'Show or set how far one mouse wheel event scrolls in full-screen mode',
  argumentHint: '[number above 0 up to 20 | reset]',
  supportsNonInteractive: false,
  load: () => import('./scrollSpeed.js'),
} satisfies Command

export default scrollSpeed
