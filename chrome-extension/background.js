import { pressKeys } from './keys.js'
import { pageAgent } from './page.js'

const HOST_NAME = 'com.anthropic.claude_code_browser_extension'
const GROUP_TITLE = 'ccz'
const GROUP_COLOR = 'orange'
const RECONNECT_MS = 2000
const KEEPALIVE_MINUTES = 0.4
const MAX_LOG_ENTRIES = 500
const MAX_TEXT_CHARS = 50_000
const MAX_SCRIPT_RESULT_CHARS = 20_000
const MAX_WAIT_SECONDS = 30
const NAVIGATION_TIMEOUT_MS = 30_000
const SCREENSHOT_QUALITY = 60
const MAX_SCREENSHOT_WIDTH = 1568
const EMULATED_WIDTH = 1366
const EMULATED_HEIGHT = 900
const PAUSED_MESSAGE =
  'The user paused ccz in the browser extension. Ask them to resume it from the extension popup.'
const SCROLL_STEP_PX = 100
const BLOCKED_SCHEMES =
  /^(chrome|chrome-extension|edge|brave|devtools|file|view-source|javascript|data):/i
const BLOCKED_HOSTS = ['chromewebstore.google.com', 'chrome.google.com']
const UNSUPPORTED_TOOLS = new Set([
  'gif_creator',
  'shortcuts_list',
  'shortcuts_execute',
  'upload_image',
])

let port = null
let sessions = 0
let isPaused = false
const dialogNotes = new Map()
const attachedTabs = new Set()
const consoleLogs = new Map()
const networkLogs = new Map()

function text(value) {
  return { content: [{ type: 'text', text: String(value) }] }
}

function connect() {
  if (port) return
  try {
    port = chrome.runtime.connectNative(HOST_NAME)
  } catch {
    port = null
    setTimeout(connect, RECONNECT_MS)
    return
  }
  port.onMessage.addListener(onHostMessage)
  port.onDisconnect.addListener(() => {
    port = null
    setTimeout(connect, RECONNECT_MS)
  })
}

function withDialogNotes(result, tabId) {
  const notes = dialogNotes.get(tabId)
  if (!notes?.length) return result
  dialogNotes.delete(tabId)
  return {
    ...result,
    content: [...result.content, { type: 'text', text: notes.join('\n') }],
  }
}

async function onHostMessage(message) {
  if (message?.type === 'mcp_connected') sessions += 1
  if (message?.type === 'mcp_disconnected') sessions = Math.max(0, sessions - 1)
  if (message?.type !== 'tool_request') return
  const { tool, args } = message.params ?? {}
  let reply
  try {
    if (isPaused) throw new Error(PAUSED_MESSAGE)
    const result = await runTool(tool, args ?? {})
    reply = { result: withDialogNotes(result, args?.tabId) }
  } catch (error) {
    reply = { error: text(error?.message ?? String(error)) }
  }
  port?.postMessage({ type: 'tool_response', ...reply })
}

async function userBlockedHosts() {
  const { blockedHosts = [] } = await chrome.storage.local.get('blockedHosts')
  return blockedHosts
}

async function assertAllowedUrl(url) {
  if (BLOCKED_SCHEMES.test(url))
    throw new Error(`ccz does not work on ${url.split(':')[0]}: pages`)
  let host
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    throw new Error(`"${url}" is not a web address`)
  }
  const blocked = [...BLOCKED_HOSTS, ...(await userBlockedHosts())]
  const isBlocked = blocked.some(
    entry => host === entry || host.endsWith(`.${entry}`),
  )
  if (isBlocked)
    throw new Error(`${host} is on the block list of the ccz extension`)
}

async function groupId() {
  const { cczGroupId } = await chrome.storage.session.get('cczGroupId')
  if (cczGroupId === undefined) return undefined
  try {
    await chrome.tabGroups.get(cczGroupId)
    return cczGroupId
  } catch {
    return undefined
  }
}

async function groupTabs() {
  const id = await groupId()
  return id === undefined ? [] : chrome.tabs.query({ groupId: id })
}

async function createGroupTab() {
  const existing = await groupId()
  const tab = await chrome.tabs.create({
    url: 'about:blank',
    active: true,
  })
  const id = await chrome.tabs.group({
    tabIds: [tab.id],
    ...(existing === undefined ? {} : { groupId: existing }),
  })
  if (existing === undefined) {
    await chrome.tabGroups.update(id, {
      title: GROUP_TITLE,
      color: GROUP_COLOR,
    })
    await chrome.storage.session.set({ cczGroupId: id })
  }
  return tab
}

async function requireTab(tabId) {
  if (typeof tabId !== 'number')
    throw new Error('tabId is missing. Call tabs_context_mcp first.')
  const tabs = await groupTabs()
  const tab = tabs.find(candidate => candidate.id === tabId)
  if (!tab)
    throw new Error(
      `Tab ${tabId} is not in the ccz tab group. Call tabs_context_mcp to see the tabs you can use.`,
    )
  if (tab.url && tab.url !== 'about:blank') await assertAllowedUrl(tab.url)
  await attach(tabId)
  return tab
}

async function tabsContext(createIfEmpty) {
  let tabs = await groupTabs()
  if (tabs.length === 0 && createIfEmpty) tabs = [await createGroupTab()]
  if (tabs.length === 0)
    return text(
      'No ccz tab group yet. Call tabs_create_mcp, or tabs_context_mcp with createIfEmpty: true.',
    )
  return text(
    JSON.stringify({
      availableTabs: tabs.map(tab => ({
        tabId: tab.id,
        title: tab.title ?? '',
        url: tab.url ?? '',
      })),
      tabGroupId: await groupId(),
    }),
  )
}

async function attach(tabId) {
  if (attachedTabs.has(tabId)) return
  await chrome.debugger.attach({ tabId }, '1.3')
  attachedTabs.add(tabId)
  await Promise.all(
    ['Page.enable', 'Runtime.enable', 'Network.enable', 'Log.enable'].map(
      method => chrome.debugger.sendCommand({ tabId }, method),
    ),
  )
  await chrome.debugger.sendCommand(
    { tabId },
    'Emulation.setFocusEmulationEnabled',
    { enabled: true },
  )
  await fitWideViewport(tabId)
}

async function fitWideViewport(tabId) {
  const { result } = await chrome.debugger.sendCommand(
    { tabId },
    'Runtime.evaluate',
    { expression: 'innerWidth', returnByValue: true },
  )
  const hasNoSize = result.value === 0
  if (!hasNoSize && result.value <= MAX_SCREENSHOT_WIDTH) return
  await chrome.debugger.sendCommand(
    { tabId },
    'Emulation.setDeviceMetricsOverride',
    {
      width: EMULATED_WIDTH,
      height: hasNoSize ? EMULATED_HEIGHT : 0,
      deviceScaleFactor: 0,
      mobile: false,
    },
  )
}

async function detachAll() {
  const tabIds = [...attachedTabs]
  attachedTabs.clear()
  await Promise.all(
    tabIds.map(tabId => chrome.debugger.detach({ tabId }).catch(() => {})),
  )
}

function answerDialog(tabId, { type, message }) {
  const isAccepted = type === 'alert' || type === 'beforeunload'
  chrome.debugger
    .sendCommand({ tabId }, 'Page.handleJavaScriptDialog', {
      accept: isAccepted,
    })
    .catch(() => {})
  const notes = dialogNotes.get(tabId) ?? []
  notes.push(
    `The page opened a ${type} dialog: "${message}". ccz ${isAccepted ? 'accepted' : 'dismissed'} it so the page would not freeze.`,
  )
  dialogNotes.set(tabId, notes)
}

async function cdp(tabId, method, params = {}) {
  await attach(tabId)
  return chrome.debugger.sendCommand({ tabId }, method, params)
}

function remember(store, tabId, entry) {
  const entries = store.get(tabId) ?? []
  entries.push(entry)
  if (entries.length > MAX_LOG_ENTRIES) entries.shift()
  store.set(tabId, entries)
}

function onDebuggerEvent({ tabId }, method, params) {
  if (method === 'Page.javascriptDialogOpening') {
    answerDialog(tabId, params)
  } else if (method === 'Runtime.consoleAPICalled') {
    const message = params.args
      .map(arg => arg.value ?? arg.description ?? '')
      .join(' ')
    remember(consoleLogs, tabId, { level: params.type, message })
  } else if (method === 'Runtime.exceptionThrown') {
    const details = params.exceptionDetails
    remember(consoleLogs, tabId, {
      level: 'error',
      message: details.exception?.description ?? details.text,
    })
  } else if (method === 'Log.entryAdded') {
    remember(consoleLogs, tabId, {
      level: params.entry.level,
      message: params.entry.text,
    })
  } else if (method === 'Network.responseReceived') {
    remember(networkLogs, tabId, {
      status: params.response.status,
      method: params.type,
      url: params.response.url,
    })
  } else if (method === 'Network.loadingFailed') {
    remember(networkLogs, tabId, {
      status: 'failed',
      method: params.type,
      url: params.errorText,
    })
  }
}

async function inPage(tabId, command, ...payload) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pageAgent,
    args: [command, payload],
  })
  const outcome = injection?.result
  if (!outcome)
    throw new Error(
      'The page did not answer. It may still be loading, or it is a page extensions cannot read.',
    )
  if (outcome.error) throw new Error(outcome.error)
  return outcome.value
}

function waitForLoad(tabId) {
  return new Promise(resolve => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener)
      clearTimeout(timer)
      resolve()
    }
    const listener = (updatedId, change) => {
      if (updatedId === tabId && change.status === 'complete') done()
    }
    const timer = setTimeout(done, NAVIGATION_TIMEOUT_MS)
    chrome.tabs.onUpdated.addListener(listener)
  })
}

async function navigate({ tabId, url }) {
  await requireTab(tabId)
  const loaded = waitForLoad(tabId)
  if (url === 'back') await chrome.tabs.goBack(tabId)
  else if (url === 'forward') await chrome.tabs.goForward(tabId)
  else {
    const target = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
    await assertAllowedUrl(target)
    await chrome.tabs.update(tabId, { url: target })
  }
  await loaded
  const tab = await chrome.tabs.get(tabId)
  return text(`Navigated to ${tab.url}\nTitle: ${tab.title ?? ''}`)
}

async function viewport(tabId) {
  const { result } = await cdp(tabId, 'Runtime.evaluate', {
    expression:
      'JSON.stringify({width: innerWidth, height: innerHeight, ratio: devicePixelRatio, scrollX, scrollY})',
    returnByValue: true,
  })
  const size = JSON.parse(result.value)
  if (!size.width || !size.height)
    throw new Error(
      'The tab has no visible area yet. Wait a second and try again.',
    )
  return { ...size, scale: Math.min(1, MAX_SCREENSHOT_WIDTH / size.width) }
}

function toPagePixels(values, scale) {
  return Array.isArray(values) ? values.map(value => value / scale) : values
}

async function screenshot(tabId, region) {
  const { width, height, ratio, scale, scrollX, scrollY } =
    await viewport(tabId)
  const [x0, y0, x1, y1] = region ?? [0, 0, width, height]
  const { data } = await cdp(tabId, 'Page.captureScreenshot', {
    format: 'jpeg',
    quality: SCREENSHOT_QUALITY,
    clip: {
      x: x0 + scrollX,
      y: y0 + scrollY,
      width: x1 - x0,
      height: y1 - y0,
      scale: region ? 1 : scale / ratio,
    },
  })
  return {
    content: [
      {
        type: 'text',
        text: region
          ? 'Zoomed region, shown larger than in the screenshot.'
          : `Screenshot ${Math.round(width * scale)}x${Math.round(height * scale)}. Image pixels are click coordinates.`,
      },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data },
      },
    ],
  }
}

async function pointOf(tabId, { ref, coordinate }) {
  if (ref) {
    const target = await inPage(tabId, 'target', ref)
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
  const { x, y, note } = await pointOf(tabId, args)
  await mouse(tabId, 'mouseMoved', x, y)
  for (let count = 1; count <= clickCount; count++) {
    await mouse(tabId, 'mousePressed', x, y, { button, clickCount: count })
    await mouse(tabId, 'mouseReleased', x, y, { button, clickCount: count })
  }
  return text(`Clicked.${note ? ` ${note}` : ''}`)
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
  return text(`Dragged from (${start.join(', ')}) to (${end.join(', ')}).`)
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

async function computer(modelArgs) {
  const { tabId, action } = modelArgs
  await requireTab(tabId)
  const { scale } = await viewport(tabId)
  const args = {
    ...modelArgs,
    coordinate: toPagePixels(modelArgs.coordinate, scale),
    start_coordinate: toPagePixels(modelArgs.start_coordinate, scale),
    region: toPagePixels(modelArgs.region, scale),
  }
  switch (action) {
    case 'screenshot':
      return screenshot(tabId)
    case 'zoom':
      if (!Array.isArray(args.region) || args.region.length !== 4)
        throw new Error('zoom needs region [x0, y0, x1, y1].')
      return screenshot(tabId, args.region)
    case 'left_click':
      return click(tabId, args, 'left', 1)
    case 'right_click':
      return click(tabId, args, 'right', 1)
    case 'double_click':
      return click(tabId, args, 'left', 2)
    case 'triple_click':
      return click(tabId, args, 'left', 3)
    case 'hover': {
      const { x, y } = await pointOf(tabId, args)
      await mouse(tabId, 'mouseMoved', x, y)
      return text(`Hovering at (${Math.round(x)}, ${Math.round(y)}).`)
    }
    case 'left_click_drag':
      return drag(tabId, args)
    case 'type':
      await cdp(tabId, 'Input.insertText', { text: String(args.text ?? '') })
      return text('Typed the text.')
    case 'key':
      await pressKeys(String(args.text ?? ''), args.repeat ?? 1, event =>
        cdp(tabId, 'Input.dispatchKeyEvent', event),
      )
      return text(`Pressed ${args.text}.`)
    case 'scroll':
      return scroll(tabId, args)
    case 'scroll_to': {
      const target = await inPage(tabId, 'target', args.ref)
      return text(`Scrolled to ${args.ref}. ${target.note}`.trim())
    }
    case 'wait': {
      const seconds = Math.min(Number(args.duration ?? 1), MAX_WAIT_SECONDS)
      await new Promise(resolve => setTimeout(resolve, seconds * 1000))
      return text(`Waited ${seconds} seconds.`)
    }
    default:
      throw new Error(`Unknown computer action: ${action}`)
  }
}

async function runScript({ tabId, text: code }) {
  await requireTab(tabId)
  if (!code)
    throw new Error(
      'No JavaScript given. Put the code in the "text" parameter.',
    )
  const { result, exceptionDetails } = await cdp(tabId, 'Runtime.evaluate', {
    expression: String(code),
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  })
  if (exceptionDetails)
    throw new Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    )
  const value =
    result.value === undefined
      ? (result.description ?? 'undefined')
      : JSON.stringify(result.value)
  return text(String(value).slice(0, MAX_SCRIPT_RESULT_CHARS))
}

function matching(entries, pattern, limit, render) {
  const test = pattern ? new RegExp(pattern, 'i') : null
  const lines = entries.map(render).filter(line => !test || test.test(line))
  return lines.slice(-(limit ?? 100))
}

async function readConsole({ tabId, pattern, limit, clear, onlyErrors }) {
  await requireTab(tabId)
  await attach(tabId)
  const entries = (consoleLogs.get(tabId) ?? []).filter(
    entry => !onlyErrors || entry.level === 'error',
  )
  const lines = matching(
    entries,
    pattern,
    limit,
    entry => `[${entry.level}] ${entry.message}`,
  )
  if (clear) consoleLogs.delete(tabId)
  return text(
    lines.length
      ? lines.join('\n')
      : 'No console messages recorded since ccz attached to this tab.',
  )
}

async function readNetwork({ tabId, urlPattern, limit, clear }) {
  await requireTab(tabId)
  await attach(tabId)
  const lines = matching(
    networkLogs.get(tabId) ?? [],
    urlPattern,
    limit,
    entry => `${entry.status} ${entry.method} ${entry.url}`,
  )
  if (clear) networkLogs.delete(tabId)
  return text(
    lines.length
      ? lines.join('\n')
      : 'No network requests recorded since ccz attached to this tab.',
  )
}

async function resizeWindow({ tabId, width, height }) {
  const tab = await requireTab(tabId)
  await chrome.windows.update(tab.windowId, { width, height })
  return text(`Window resized to ${width}x${height}.`)
}

async function uploadFiles({ tabId, ref, paths }) {
  await requireTab(tabId)
  if (!Array.isArray(paths) || paths.length === 0)
    throw new Error('paths must list at least one file on this computer.')
  await inPage(tabId, 'markUpload', ref)
  try {
    const { root } = await cdp(tabId, 'DOM.getDocument', { depth: 0 })
    const { nodeId } = await cdp(tabId, 'DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-ccz-upload]',
    })
    await cdp(tabId, 'DOM.setFileInputFiles', { files: paths, nodeId })
  } finally {
    await inPage(tabId, 'unmarkUpload')
  }
  return text(
    `Attached ${paths.length} file${paths.length === 1 ? '' : 's'} to ${ref}.`,
  )
}

async function status() {
  const tabs = await groupTabs()
  return {
    isHostConnected: Boolean(port),
    sessions,
    isPaused,
    tabs: tabs.map(tab => ({
      id: tab.id,
      title: tab.title || tab.url || 'New tab',
      isAttached: attachedTabs.has(tab.id),
    })),
  }
}

async function setPaused(paused) {
  isPaused = paused
  await chrome.storage.session.set({ isPaused })
  if (paused) await detachAll()
  return status()
}

function onPopupMessage(message, _sender, respond) {
  const answer =
    message?.type === 'pause'
      ? setPaused(true)
      : message?.type === 'resume'
        ? setPaused(false)
        : status()
  answer.then(respond)
  return true
}

async function runTool(tool, args) {
  if (UNSUPPORTED_TOOLS.has(tool))
    throw new Error(`${tool} is not supported by the ccz extension.`)
  switch (tool) {
    case 'tabs_context_mcp':
      return tabsContext(Boolean(args.createIfEmpty))
    case 'tabs_create_mcp': {
      const tab = await createGroupTab()
      return text(`Created tab ${tab.id} in the ccz tab group.`)
    }
    case 'tabs_close_mcp':
      await requireTab(args.tabId)
      await chrome.tabs.remove(args.tabId)
      return text(`Closed tab ${args.tabId}.`)
    case 'file_upload':
      return uploadFiles(args)
    case 'navigate':
      return navigate(args)
    case 'read_page':
      await requireTab(args.tabId)
      return text(
        await inPage(args.tabId, 'read', {
          filter: args.filter ?? 'interactive',
          depth: args.depth ?? 15,
          refId: args.ref_id ?? null,
          maxChars: args.max_chars ?? 20_000,
        }),
      )
    case 'find':
      await requireTab(args.tabId)
      return text(await inPage(args.tabId, 'find', String(args.query ?? '')))
    case 'get_page_text':
      await requireTab(args.tabId)
      return text(await inPage(args.tabId, 'pageText', MAX_TEXT_CHARS))
    case 'form_input':
      await requireTab(args.tabId)
      return text(await inPage(args.tabId, 'setValue', args.ref, args.value))
    case 'computer':
      return computer(args)
    case 'javascript_tool':
      return runScript(args)
    case 'read_console_messages':
      return readConsole(args)
    case 'read_network_requests':
      return readNetwork(args)
    case 'resize_window':
      return resizeWindow(args)
    case 'update_plan':
      return text(
        'Plan noted. ccz asks its user for permission itself, so no approval is needed here.',
      )
    default:
      throw new Error(`Unknown tool: ${tool}`)
  }
}

chrome.debugger.onEvent.addListener(onDebuggerEvent)
chrome.debugger.onDetach.addListener(({ tabId }) => attachedTabs.delete(tabId))
chrome.tabs.onRemoved.addListener(tabId => {
  attachedTabs.delete(tabId)
  consoleLogs.delete(tabId)
  networkLogs.delete(tabId)
})
chrome.alarms.create('keepalive', { periodInMinutes: KEEPALIVE_MINUTES })
chrome.alarms.onAlarm.addListener(connect)
chrome.runtime.onStartup.addListener(connect)
chrome.runtime.onInstalled.addListener(connect)
chrome.runtime.onMessage.addListener(onPopupMessage)
chrome.storage.session.get('isPaused').then(stored => {
  isPaused = Boolean(stored.isPaused)
})
connect()
