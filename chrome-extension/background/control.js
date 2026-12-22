import { detachAll, isAttached } from './debugger.js'
import { addDemoStep, demoSummary, startDemo, stopDemo } from './demo.js'
import { isHostConnected, sessionCount } from './host.js'
import { groupTabs } from './tabs.js'

let paused = false

export function isPaused() {
  return paused
}

async function status() {
  const tabs = await groupTabs()
  return {
    demo: await demoSummary(),
    isHostConnected: isHostConnected(),
    sessions: sessionCount(),
    isPaused: paused,
    tabs: tabs.map(tab => ({
      id: tab.id,
      title: tab.title || tab.url || 'New tab',
      isAttached: isAttached(tab.id),
    })),
  }
}

async function setPaused(next) {
  paused = next
  await chrome.storage.session.set({ isPaused: paused })
  if (paused) await detachAll()
  return status()
}

async function answerPopup(message) {
  if (message.type === 'pause') return setPaused(true)
  if (message.type === 'resume') return setPaused(false)
  if (message.type === 'demo_start') await startDemo(message.tabId)
  if (message.type === 'demo_stop') await stopDemo()
  return status()
}

function onMessage(message, sender, respond) {
  if (message?.type === 'demo_step') {
    addDemoStep(String(message.text), sender.tab?.id)
    return false
  }
  answerPopup(message ?? {})
    .then(respond)
    .catch(error => respond({ error: error?.message ?? String(error) }))
  return true
}

export async function startControl() {
  chrome.runtime.onMessage.addListener(onMessage)
  const stored = await chrome.storage.session.get('isPaused')
  paused = Boolean(stored.isPaused)
}
