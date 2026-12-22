import { withoutQuery } from '../lib/address.js'
import { recordSteps } from '../page/recorder.js'
import { MAX_DEMO_STEPS } from './config.js'
import { text } from './result.js'
import { assertAllowedUrl } from './tabs.js'

let writes = Promise.resolve()

async function readDemo() {
  const { demo } = await chrome.storage.local.get('demo')
  return demo ?? null
}

async function injectRecorder(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, func: recordSteps })
}

export async function startDemo(tabId) {
  const tab = await chrome.tabs.get(tabId)
  await assertAllowedUrl(tab.url ?? '')
  await injectRecorder(tabId)
  await chrome.storage.local.set({
    demo: {
      tabId,
      isRecording: true,
      startedAt: new Date().toISOString(),
      steps: [`Started on ${withoutQuery(tab.url)}`],
    },
  })
}

export async function stopDemo() {
  const demo = await readDemo()
  if (demo)
    await chrome.storage.local.set({ demo: { ...demo, isRecording: false } })
}

async function saveStep(step, tabId) {
  const demo = await readDemo()
  if (!demo?.isRecording || demo.tabId !== tabId) return
  if (demo.steps.at(-1) === step || demo.steps.length >= MAX_DEMO_STEPS) return
  await chrome.storage.local.set({
    demo: { ...demo, steps: [...demo.steps, step] },
  })
}

export function addDemoStep(step, tabId) {
  writes = writes.then(() => saveStep(step, tabId)).catch(() => {})
  return writes
}

async function onTabLoaded(tabId, url) {
  const demo = await readDemo()
  if (!demo?.isRecording || demo.tabId !== tabId) return
  await addDemoStep(`Page loaded: ${withoutQuery(url)}`, tabId)
  await injectRecorder(tabId).catch(() => {})
}

export async function demoSummary() {
  const demo = await readDemo()
  return {
    isRecording: Boolean(demo?.isRecording),
    steps: demo ? demo.steps.length - 1 : 0,
  }
}

export async function demoResult() {
  const demo = await readDemo()
  if (!demo || demo.steps.length <= 1)
    throw new Error(
      'No demo is recorded. The user records one from the ccz extension popup with "Record a demo".',
    )
  const state = demo.isRecording ? 'still recording' : 'finished'
  const steps = demo.steps.map((step, index) => `${index + 1}. ${step}`)
  return text(
    `Demo recorded by the user (${state}, started ${demo.startedAt}). Typed text is never recorded, only which field was used.\n${steps.join('\n')}`,
  )
}

export function watchDemoTab() {
  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.status === 'complete')
      onTabLoaded(tabId, tab.url ?? '').catch(() => {})
  })
}
