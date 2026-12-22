import {
  BLOCKED_HOSTS,
  BLOCKED_SCHEMES,
  GROUP_COLOR,
  GROUP_TITLE,
} from './config.js'
import { attach } from './debugger.js'
import { addTabNote, text } from './result.js'

async function userBlockedHosts() {
  const { blockedHosts = [] } = await chrome.storage.local.get('blockedHosts')
  return blockedHosts
}

export async function assertAllowedUrl(url) {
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

export async function groupTabs() {
  const id = await groupId()
  return id === undefined ? [] : chrome.tabs.query({ groupId: id })
}

export async function createGroupTab() {
  const existing = await groupId()
  const tab = await chrome.tabs.create({ url: 'about:blank', active: true })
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

export async function requireTab(tabId) {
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

export async function tabsContext(createIfEmpty) {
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

export async function closeTab(tabId) {
  await requireTab(tabId)
  await chrome.tabs.remove(tabId)
  return text(`Closed tab ${tabId}.`)
}

export async function resizeWindow({ tabId, width, height }) {
  const tab = await requireTab(tabId)
  await chrome.windows.update(tab.windowId, { width, height })
  return text(`Window resized to ${width}x${height}.`)
}

async function adoptOpenedTab(tab) {
  if (tab.openerTabId === undefined) return
  const id = await groupId()
  const opener = await chrome.tabs.get(tab.openerTabId).catch(() => null)
  if (id === undefined || opener?.groupId !== id) return
  await chrome.tabs.group({ tabIds: [tab.id], groupId: id })
  const url = tab.pendingUrl || tab.url
  addTabNote(
    tab.openerTabId,
    `The page opened a new tab, ${tab.id}${url ? ` (${url})` : ''}. It is in the ccz tab group, so you can use tabId ${tab.id}.`,
  )
}

export function watchOpenedTabs() {
  chrome.tabs.onCreated.addListener(tab => {
    adoptOpenedTab(tab).catch(() => {})
  })
}
