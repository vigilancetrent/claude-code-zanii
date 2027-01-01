import type { Frame } from './frame.js'
import { createScreen, type StylePool } from './screen.js'

export function canRepaintEveryCell(previous: Frame, next: Frame): boolean {
  return (
    previous.screen.width === next.screen.width &&
    previous.screen.height === next.screen.height
  )
}

export function blankPreviousFrameForFullRepaint(
  previous: Frame,
  next: Frame,
  stylePool: StylePool,
): Frame {
  const { width, height, charPool, hyperlinkPool } = next.screen
  next.screen.damage = { x: 0, y: 0, width, height }
  return {
    ...previous,
    screen: createScreen(width, height, stylePool, charPool, hyperlinkPool),
  }
}
