import { pressKeys } from '../lib/keys.js'
import { CLICK_SETTLE_MS, MAX_WAIT_SECONDS, SCROLL_STEP_PX } from './config.js'
import { cdp } from './debugger.js'
import { inFrame, parseRef, withRef } from './frames.js'
import { text } from './result.js'
import { screenshot, toPagePixels, viewport } from './screenshot.js'
import { requireTab } from './tabs.js'

const CLICKS = {
  left_click: ['left', 1],
  right_click: ['right', 1],
  double_click: ['left', 2],
  triple_click: ['left', 3],
}

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

async function pointOf(tabId, { ref, coordinate }) {
  if (ref) {
    if (parseRef(ref).frameId !== 0) return { frameRef: ref }
    const target = await inFrame(tabId, 0, 'target', ref)
    return { x: target.x, y: target.y, note: target.note }
  }
  if (!Array.isArray(coordinate) || coordinate.length !== 2)
    throw new Error('Give a ref or a coordinate [x, y].')
  return { x: coordinate[0], y: coordinate[1], note: '' }
}

async function mouse(tabId, type, x, y, extra = {}) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, ...extra })
}

async function click(tabId, args, button, clickCount) {
  const { x, y, note, frameRef } = await pointOf(tabId, args)
  if (frameRef) {
    await withRef(tabId, frameRef, 'domClick')
    await sleep(CLICK_SETTLE_MS)
    return text('Clicked (inside an iframe).')
  }
  await mouse(tabId, 'mouseMoved', x, y)
  for (let count = 1; count <= clickCount; count++) {
    await mouse(tabId, 'mousePressed', x, y, { button, clickCount: count })
    await mouse(tabId, 'mouseReleased', x, y, { button, clickCount: count })
  }
  await sleep(CLICK_SETTLE_MS)
  return text(`Clicked.${note ? ` ${note}` : ''}`)
}

async function hover(tabId, args) {
  const { x, y, frameRef } = await pointOf(tabId, args)
  if (frameRef)
    throw new Error(
      'Hover by ref does not work inside an iframe. Take a screenshot and hover by coordinate.',
    )
  await mouse(tabId, 'mouseMoved', x, y)
  return text('Hovering.')
}

async function drag(tabId, { start_coordinate: start, coordinate: end }) {
  if (!start || !end)
    throw new Error('left_click_drag needs start_coordinate and coordinate.')
  await mouse(tabId, 'mouseMoved', start[0], start[1])
  await mouse(tabId, 'mousePressed', start[0], start[1], {
    button: 'left',
    clickCount: 1,
  })
  await mouse(tabId, 'mouseMoved', end[0], end[1], { button: 'left' })
  await mouse(tabId, 'mouseReleased', end[0], end[1], {
    button: 'left',
    clickCount: 1,
  })
  return text('Dragged.')
}

async function scroll(tabId, args) {
  const { width, height } = await viewport(tabId)
  const [x, y] = args.coordinate ?? [width / 2, height / 2]
  const distance = (args.scroll_amount ?? 3) * SCROLL_STEP_PX
  const delta = {
    up: [0, -distance],
    down: [0, distance],
    left: [-distance, 0],
    right: [distance, 0],
  }[args.scroll_direction ?? 'down']
  if (!delta) throw new Error('scroll_direction is up, down, left or right.')
  await mouse(tabId, 'mouseWheel', x, y, { deltaX: delta[0], deltaY: delta[1] })
  return text(`Scrolled ${args.scroll_direction ?? 'down'}.`)
}

async function scrollTo(tabId, ref) {
  const target = await withRef(tabId, ref, 'target')
  return text(`Scrolled to ${ref}. ${target.note ?? ''}`.trim())
}

async function wait(duration) {
  const seconds = Math.min(Number(duration ?? 1), MAX_WAIT_SECONDS)
  await sleep(seconds * 1000)
  return text(`Waited ${seconds} seconds.`)
}

async function typeText(tabId, value) {
  await cdp(tabId, 'Input.insertText', { text: String(value ?? '') })
  return text('Typed the text.')
}

async function pressKey(tabId, { text: keys, repeat }) {
  await pressKeys(String(keys ?? ''), repeat ?? 1, event =>
    cdp(tabId, 'Input.dispatchKeyEvent', event),
  )
  return text(`Pressed ${keys}.`)
}

function zoom(tabId, region) {
  if (!Array.isArray(region) || region.length !== 4)
    throw new Error('zoom needs region [x0, y0, x1, y1].')
  return screenshot(tabId, region)
}

export async function computer(modelArgs) {
  const { tabId, action } = modelArgs
  await requireTab(tabId)
  const { scale } = await viewport(tabId)
  const args = {
    ...modelArgs,
    coordinate: toPagePixels(modelArgs.coordinate, scale),
    start_coordinate: toPagePixels(modelArgs.start_coordinate, scale),
    region: toPagePixels(modelArgs.region, scale),
  }
  if (CLICKS[action]) return click(tabId, args, ...CLICKS[action])
  const actions = {
    screenshot: () => screenshot(tabId),
    zoom: () => zoom(tabId, args.region),
    hover: () => hover(tabId, args),
    left_click_drag: () => drag(tabId, args),
    type: () => typeText(tabId, args.text),
    key: () => pressKey(tabId, args),
    scroll: () => scroll(tabId, args),
    scroll_to: () => scrollTo(tabId, args.ref),
    wait: () => wait(args.duration),
  }
  if (!actions[action]) throw new Error(`Unknown computer action: ${action}`)
  return actions[action]()
}
