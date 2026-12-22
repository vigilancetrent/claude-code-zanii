const signal = document.getElementById('signal')
const state = document.getElementById('state')
const detail = document.getElementById('detail')
const tabsSection = document.getElementById('tabs-section')
const tabsList = document.getElementById('tabs')
const toggle = document.getElementById('toggle')
const demo = document.getElementById('demo')
const demoLabel = document.getElementById('demo-label')
const demoDetail = document.getElementById('demo-detail')

const DEMO_HELP =
  'Do a task once in this tab and ccz can learn the steps. What you type is never recorded.'

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function describe(status) {
  if (status.isPaused)
    return {
      tone: 'stop',
      title: 'Paused',
      text: 'ccz cannot use this browser until you resume it.',
    }
  if (!status.isHostConnected)
    return {
      tone: 'warn',
      title: 'Not set up',
      text: 'Run "ccz --chrome" once on this computer, then reopen this window.',
    }
  if (status.sessions === 0)
    return {
      tone: '',
      title: 'Ready',
      text: 'Waiting for a session started with "ccz --chrome".',
    }
  return {
    tone: 'good',
    title: 'Connected',
    text: `${plural(status.sessions, 'ccz session')} can use this browser.`,
  }
}

function tabRow(tab) {
  const item = document.createElement('li')
  const open = document.createElement('button')
  const title = document.createElement('span')
  open.type = 'button'
  title.className = 'title'
  title.textContent = tab.title
  open.append(title)
  if (tab.isAttached) {
    const pill = document.createElement('span')
    pill.className = 'pill'
    pill.textContent = 'In use'
    open.append(pill)
  }
  open.addEventListener('click', () =>
    chrome.tabs.update(tab.id, { active: true }),
  )
  item.append(open)
  return item
}

function showTabs(tabs) {
  tabsSection.hidden = tabs.length === 0
  tabsList.replaceChildren(...tabs.map(tabRow))
}

function showDemo({ isRecording, steps }) {
  demoLabel.textContent = isRecording ? 'Stop recording' : 'Record a demo'
  demo.className = isRecording ? 'button danger recording' : 'button'
  demo.dataset.next = isRecording ? 'demo_stop' : 'demo_start'
  if (isRecording)
    demoDetail.textContent = `Recording this tab. ${plural(steps, 'step')} so far.`
  else if (steps > 0)
    demoDetail.textContent = `${plural(steps, 'step')} recorded. Tell ccz: "read my demo and save notes for this site".`
  else demoDetail.textContent = DEMO_HELP
}

function showPause(isPaused) {
  toggle.textContent = isPaused ? 'Resume ccz' : 'Pause ccz'
  toggle.className = isPaused ? 'button primary' : 'button'
  toggle.dataset.next = isPaused ? 'resume' : 'pause'
}

function show(status) {
  if (status.error) {
    demoDetail.textContent = status.error
    return
  }
  const { tone, title, text } = describe(status)
  signal.className = `signal ${tone}`.trim()
  state.textContent = title
  detail.textContent = text
  showTabs(status.tabs)
  showDemo(status.demo)
  showPause(status.isPaused)
}

async function ask(type, extra = {}) {
  try {
    show(await chrome.runtime.sendMessage({ type, ...extra }))
  } catch {
    signal.className = 'signal warn'
    state.textContent = 'Restarting'
    detail.textContent = 'Close this window and open it again.'
  }
}

toggle.addEventListener('click', () => ask(toggle.dataset.next))
demo.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  ask(demo.dataset.next, { tabId: tab?.id })
})
document
  .getElementById('settings')
  .addEventListener('click', () => chrome.runtime.openOptionsPage())
document.getElementById('version').textContent =
  `v${chrome.runtime.getManifest().version}`
demoDetail.textContent = DEMO_HELP
ask('status')
