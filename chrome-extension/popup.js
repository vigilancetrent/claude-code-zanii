const dot = document.getElementById('dot')
const state = document.getElementById('state')
const detail = document.getElementById('detail')
const tabsSection = document.getElementById('tabs-section')
const tabsList = document.getElementById('tabs')
const toggle = document.getElementById('toggle')

function describe(status) {
  if (status.isPaused)
    return [
      'stop',
      'Paused',
      'ccz cannot use this browser until you resume it.',
    ]
  if (!status.isHostConnected)
    return [
      'warn',
      'ccz is not set up',
      'Run "ccz --chrome" once on this computer, then reopen this popup.',
    ]
  if (status.sessions === 0)
    return [
      '',
      'Ready',
      'Waiting for a ccz session started with "ccz --chrome".',
    ]
  const count =
    status.sessions === 1
      ? 'One ccz session is'
      : `${status.sessions} ccz sessions are`
  return ['good', 'Connected', `${count} connected to this browser.`]
}

function showTabs(tabs) {
  tabsSection.hidden = tabs.length === 0
  tabsList.replaceChildren(
    ...tabs.map(tab => {
      const item = document.createElement('li')
      const open = document.createElement('button')
      open.type = 'button'
      open.textContent = tab.title
      open.addEventListener('click', () =>
        chrome.tabs.update(tab.id, { active: true }),
      )
      item.append(open)
      if (tab.isAttached) {
        const tag = document.createElement('span')
        tag.className = 'tag'
        tag.textContent = 'in use'
        item.append(tag)
      }
      return item
    }),
  )
}

function show(status) {
  const [tone, title, text] = describe(status)
  dot.className = `dot ${tone}`.trim()
  state.textContent = title
  detail.textContent = text
  showTabs(status.tabs)
  toggle.textContent = status.isPaused ? 'Resume ccz' : 'Pause ccz'
  toggle.className = status.isPaused ? 'button primary' : 'button danger'
  toggle.dataset.next = status.isPaused ? 'resume' : 'pause'
}

async function ask(type) {
  try {
    show(await chrome.runtime.sendMessage({ type }))
  } catch {
    dot.className = 'dot warn'
    state.textContent = 'Extension is restarting'
    detail.textContent = 'Close this popup and open it again.'
  }
}

toggle.addEventListener('click', () => ask(toggle.dataset.next))
document
  .getElementById('settings')
  .addEventListener('click', () => chrome.runtime.openOptionsPage())
ask('status')
