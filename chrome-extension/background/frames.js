import { pageAgent } from '../page/agent.js'

const FRAME_REF = /^f(\d+)_(ref_\d+)$/
const MIN_FRAME_SIDE = 60
const MAX_FRAME_LINES = 60
const NO_ANSWER =
  'The page did not answer. It may still be loading, or it is a page extensions cannot read.'

export function parseRef(ref) {
  const match = FRAME_REF.exec(String(ref ?? ''))
  return match
    ? { frameId: Number(match[1]), ref: match[2] }
    : { frameId: 0, ref }
}

export function tagRefs(text, frameId) {
  return frameId === 0
    ? text
    : text.replace(/\[(ref_\d+)\]/g, `[f${frameId}_$1]`)
}

async function run(tabId, target, command, payload) {
  return chrome.scripting.executeScript({
    target: { tabId, ...target },
    func: pageAgent,
    args: [command, payload],
  })
}

export async function inFrame(tabId, frameId, command, ...payload) {
  const [injection] = await run(
    tabId,
    { frameIds: [frameId] },
    command,
    payload,
  )
  const outcome = injection?.result
  if (!outcome) throw new Error(NO_ANSWER)
  if (outcome.error) throw new Error(outcome.error)
  return outcome.value
}

export function withRef(tabId, taggedRef, command, ...rest) {
  const { frameId, ref } = parseRef(taggedRef)
  return inFrame(tabId, frameId, command, ref, ...rest)
}

async function inEveryFrame(tabId, command, ...payload) {
  const injections = await run(tabId, { allFrames: true }, command, payload)
  const top = injections.find(injection => injection.frameId === 0)?.result
  if (!top) throw new Error(NO_ANSWER)
  if (top.error) throw new Error(top.error)
  const inner = injections
    .filter(injection => injection.frameId !== 0 && injection.result?.value)
    .map(injection => ({
      frameId: injection.frameId,
      value: injection.result.value,
    }))
  return { top: top.value, inner }
}

async function visibleFrames(tabId) {
  const { inner } = await inEveryFrame(tabId, 'frameInfo')
  const isBigEnough = ({ value }) =>
    value.width >= MIN_FRAME_SIDE && value.height >= MIN_FRAME_SIDE
  return new Map(
    inner.filter(isBigEnough).map(({ frameId, value }) => [frameId, value.url]),
  )
}

function frameSection(url, frameId, body) {
  const lines = tagRefs(body, frameId).split('\n')
  const shown = lines.slice(0, MAX_FRAME_LINES)
  const more = lines.length - shown.length
  return [
    `iframe ${url}:`,
    ...shown.map(line => `  ${line}`),
    ...(more > 0 ? [`  (${more} more lines in this iframe)`] : []),
  ].join('\n')
}

async function withFrameSections(tabId, command, ...payload) {
  const [{ top, inner }, frames] = await Promise.all([
    inEveryFrame(tabId, command, ...payload),
    visibleFrames(tabId),
  ])
  const sections = inner
    .filter(({ frameId }) => frames.has(frameId))
    .map(({ frameId, value }) =>
      frameSection(frames.get(frameId), frameId, value),
    )
  return { top, sections }
}

export async function readAllFrames(tabId, options) {
  if (options.refId) {
    const { frameId, ref } = parseRef(options.refId)
    const body = await inFrame(tabId, frameId, 'read', {
      ...options,
      refId: ref,
    })
    return tagRefs(body, frameId)
  }
  const { top, sections } = await withFrameSections(tabId, 'read', options)
  if (sections.length === 0) return top
  const [body, viewport] = top.split('\n\nViewport: ')
  return `${body}\n\n${sections.join('\n\n')}\n\nViewport: ${viewport}`
}

export async function findAllFrames(tabId, query) {
  const { top, sections } = await withFrameSections(tabId, 'find', query)
  const found = [top, ...sections].filter(Boolean)
  if (found.length === 0)
    return `Nothing matches "${query}". Matching is by words in the role, label and text, so try simpler words, or read_page.`
  return found.join('\n\n')
}

export async function textAllFrames(tabId, maxChars) {
  const { top, sections } = await withFrameSections(tabId, 'pageText', maxChars)
  return [top, ...sections].join('\n\n').slice(0, maxChars)
}
