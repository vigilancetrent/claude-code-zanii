import { cdp } from './debugger.js'
import { inFrame, parseRef } from './frames.js'
import { text } from './result.js'
import { requireTab } from './tabs.js'

export async function uploadFiles({ tabId, ref, paths }) {
  await requireTab(tabId)
  if (!Array.isArray(paths) || paths.length === 0)
    throw new Error('paths must list at least one file on this computer.')
  if (parseRef(ref).frameId !== 0)
    throw new Error('file_upload does not work inside an iframe yet.')
  await inFrame(tabId, 0, 'markUpload', ref)
  try {
    const { root } = await cdp(tabId, 'DOM.getDocument', { depth: 0 })
    const { nodeId } = await cdp(tabId, 'DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-ccz-upload]',
    })
    await cdp(tabId, 'DOM.setFileInputFiles', { files: paths, nodeId })
  } finally {
    await inFrame(tabId, 0, 'unmarkUpload')
  }
  return text(
    `Attached ${paths.length} file${paths.length === 1 ? '' : 's'} to ${ref}.`,
  )
}
