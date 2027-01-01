import { describe, expect, test } from 'bun:test'
import type { ScrollBoxHandle } from '@anthropic/ink'
import { jumpBy } from '../ScrollKeybindingHandler.js'

const CONTENT_ROWS = 100
const VIEWPORT_ROWS = 20
const LAST_SCROLL_TOP = CONTENT_ROWS - VIEWPORT_ROWS

function scrollBoxAt(scrollTop: number, following: boolean) {
  const box = { scrollTop, following }
  const handle = {
    getScrollHeight: () => CONTENT_ROWS,
    getViewportHeight: () => VIEWPORT_ROWS,
    getScrollTop: () => box.scrollTop,
    getPendingDelta: () => 0,
    isSticky: () => box.following,
    scrollTo: (y: number) => {
      box.scrollTop = y
      box.following = false
    },
    scrollToBottom: () => {
      box.scrollTop = LAST_SCROLL_TOP
      box.following = true
    },
  } as unknown as ScrollBoxHandle
  return { box, handle }
}

describe('jumpBy', () => {
  test('reaching the bottom starts following again by default', () => {
    const { box, handle } = scrollBoxAt(70, false)
    expect(jumpBy(handle, 50, true)).toBe(true)
    expect(box).toEqual({ scrollTop: LAST_SCROLL_TOP, following: true })
  })

  test('with auto-scroll off, reaching the bottom keeps following paused', () => {
    const { box, handle } = scrollBoxAt(70, false)
    expect(jumpBy(handle, 50, false)).toBe(false)
    expect(box).toEqual({ scrollTop: LAST_SCROLL_TOP, following: false })
  })

  test('with auto-scroll off, a view that is already following keeps following', () => {
    const { box, handle } = scrollBoxAt(LAST_SCROLL_TOP, true)
    expect(jumpBy(handle, 10, false)).toBe(true)
    expect(box.following).toBe(true)
  })
})
