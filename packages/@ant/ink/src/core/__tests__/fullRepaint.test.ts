import { describe, expect, test } from 'bun:test'
import type { Frame } from '../frame.js'
import {
  blankPreviousFrameForFullRepaint,
  canRepaintEveryCell,
} from '../fullRepaint.js'
import { LogUpdate } from '../log-update.js'
import {
  CellWidth,
  CharPool,
  createScreen,
  HyperlinkPool,
  StylePool,
  setCellAt,
} from '../screen.js'

const COLUMNS = 10
const ROWS = 3
const ANCHOR_CURSOR = { x: 0, y: 0, visible: true }

function frameShowing(
  text: string,
  stylePool: StylePool,
  charPool: CharPool,
  hyperlinkPool: HyperlinkPool,
): Frame {
  const screen = createScreen(COLUMNS, ROWS, stylePool, charPool, hyperlinkPool)
  for (const [column, char] of [...text].entries()) {
    setCellAt(screen, column, 1, {
      char,
      styleId: stylePool.none,
      width: CellWidth.Narrow,
      hyperlink: undefined,
    })
  }
  return {
    screen,
    viewport: { width: COLUMNS, height: ROWS + 1 },
    cursor: ANCHOR_CURSOR,
  }
}

function writtenText(diff: ReturnType<LogUpdate['render']>): string {
  return diff
    .map(patch => (patch.type === 'stdout' ? patch.content : ''))
    .join('')
}

describe('blankPreviousFrameForFullRepaint', () => {
  test('an unchanged frame is written again in full', () => {
    const stylePool = new StylePool()
    const charPool = new CharPool()
    const hyperlinkPool = new HyperlinkPool()
    const shown = frameShowing('stale', stylePool, charPool, hyperlinkPool)
    const next = frameShowing('stale', stylePool, charPool, hyperlinkPool)
    const log = new LogUpdate({ isTTY: true, stylePool })

    expect(writtenText(log.render(shown, next, true, false))).toBe('')

    const blankPrevious = blankPreviousFrameForFullRepaint(
      shown,
      next,
      stylePool,
    )
    const repainted = writtenText(log.render(blankPrevious, next, true, false))

    expect(repainted).toContain('stale')
    expect(next.screen.damage).toEqual({
      x: 0,
      y: 0,
      width: COLUMNS,
      height: ROWS,
    })
  })

  test('is skipped while the screen size is changing', () => {
    const stylePool = new StylePool()
    const charPool = new CharPool()
    const hyperlinkPool = new HyperlinkPool()
    const shown = frameShowing('a', stylePool, charPool, hyperlinkPool)
    const wider: Frame = {
      ...shown,
      screen: createScreen(
        COLUMNS + 1,
        ROWS,
        stylePool,
        charPool,
        hyperlinkPool,
      ),
    }
    expect(canRepaintEveryCell(shown, shown)).toBe(true)
    expect(canRepaintEveryCell(shown, wider)).toBe(false)
  })
})
