import {
  EMULATED_HEIGHT,
  EMULATED_WIDTH,
  MAX_LOG_ENTRIES,
  MAX_SCREENSHOT_WIDTH,
} from './config.js'
import { addTabNote, text } from './result.js'

const attachedTabs = new Set()
const consoleLogs = new Map()
const networkLogs = new Map()
const ENABLED_DOMAINS = [
  'Page.enable',
  'Runtime.enable',
  'Network.enable',
  'Log.enable',
]

export function isAttached(tabId) {
  return attachedTabs.has(tabId)
}

export async function attach(tabId) {
  if (attachedTabs.has(tabId)) return
  await chrome.debugger.attach({ tabId }, '1.3')
  attachedTabs.add(tabId)
  await Promise.all(
    ENABLED_DOMAINS.map(method =>
      chrome.debugger.sendCommand({ tabId }, method),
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

export async function cdp(tabId, method, params = {}) {
  await attach(tabId)
  return chrome.debugger.sendCommand({ tabId }, method, params)
}

export async function detachAll() {
  const tabIds = [...attachedTabs]
  attachedTabs.clear()
  await Promise.all(
    tabIds.map(tabId => chrome.debugger.detach({ tabId }).catch(() => {})),
  )
}

export function forgetTab(tabId) {
  attachedTabs.delete(tabId)
  consoleLogs.delete(tabId)
  networkLogs.delete(tabId)
}

function answerDialog(tabId, { type, message }) {
  const isAccepted = type === 'alert' || type === 'beforeunload'
  chrome.debugger
    .sendCommand({ tabId }, 'Page.handleJavaScriptDialog', {
      accept: isAccepted,
    })
    .catch(() => {})
  addTabNote(
    tabId,
    `The page opened a ${type} dialog: "${message}". ccz ${isAccepted ? 'accepted' : 'dismissed'} it so the page would not freeze.`,
  )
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
      .map(argument => argument.value ?? argument.description ?? '')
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

function matching(entries, pattern, limit, render) {
  const test = pattern ? new RegExp(pattern, 'i') : null
  const lines = entries.map(render).filter(line => !test || test.test(line))
  return lines.slice(-(limit ?? 100))
}

export function readConsole({ tabId, pattern, limit, clear, onlyErrors }) {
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

export function readNetwork({ tabId, urlPattern, limit, clear }) {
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

export function watchDebugger() {
  chrome.debugger.onEvent.addListener(onDebuggerEvent)
  chrome.debugger.onDetach.addListener(({ tabId }) =>
    attachedTabs.delete(tabId),
  )
}
