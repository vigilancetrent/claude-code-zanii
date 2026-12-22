import { HOST_NAME, PAUSED_MESSAGE, RECONNECT_MS } from './config.js'
import { text, withTabNotes } from './result.js'

let port = null
let sessions = 0
let handlers = null

export function isHostConnected() {
  return Boolean(port)
}

export function sessionCount() {
  return sessions
}

export function startHost(toolHandlers) {
  handlers = toolHandlers
  connect()
}

export function connect() {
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
    sessions = 0
    setTimeout(connect, RECONNECT_MS)
  })
}

async function answer(tool, args) {
  try {
    if (handlers.isPaused()) throw new Error(PAUSED_MESSAGE)
    const result = await handlers.runTool(tool, args)
    return { result: withTabNotes(result, args.tabId) }
  } catch (error) {
    return { error: text(error?.message ?? String(error)) }
  }
}

async function onHostMessage(message) {
  if (message?.type === 'mcp_connected') sessions += 1
  if (message?.type === 'mcp_disconnected') sessions = Math.max(0, sessions - 1)
  if (message?.type !== 'tool_request') return
  const { tool, args } = message.params ?? {}
  const reply = await answer(tool, args ?? {})
  const requestId =
    message.request_id === undefined ? {} : { request_id: message.request_id }
  port?.postMessage({ type: 'tool_response', ...requestId, ...reply })
}
