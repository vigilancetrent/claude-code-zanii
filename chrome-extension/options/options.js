const field = document.getElementById('blocked')
const saved = document.getElementById('saved')

function hostsFrom(text) {
  return text
    .split('\n')
    .map(line =>
      line
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, ''),
    )
    .filter(Boolean)
}

chrome.storage.local.get('blockedHosts').then(({ blockedHosts = [] }) => {
  field.value = blockedHosts.join('\n')
})

document.getElementById('save').addEventListener('click', async () => {
  const blockedHosts = hostsFrom(field.value)
  await chrome.storage.local.set({ blockedHosts })
  field.value = blockedHosts.join('\n')
  saved.textContent = `Saved. ${blockedHosts.length} site${blockedHosts.length === 1 ? '' : 's'} blocked.`
})

document.getElementById('version').textContent =
  `v${chrome.runtime.getManifest().version}`
