import { NAVIGATION_TIMEOUT_MS } from './config.js'
import { text } from './result.js'
import { assertAllowedUrl, requireTab } from './tabs.js'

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

export async function navigate({ tabId, url }) {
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
