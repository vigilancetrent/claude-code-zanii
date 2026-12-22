import { computer } from './computer.js'
import {
  DEFAULT_READ_CHARS,
  DEFAULT_READ_DEPTH,
  MAX_TEXT_CHARS,
  UNSUPPORTED_TOOLS,
} from './config.js'
import { readConsole, readNetwork } from './debugger.js'
import { demoResult } from './demo.js'
import {
  findAllFrames,
  parseRef,
  readAllFrames,
  textAllFrames,
  withRef,
} from './frames.js'
import { navigate } from './navigation.js'
import { text } from './result.js'
import { runScript } from './script.js'
import {
  closeTab,
  createGroupTab,
  requireTab,
  resizeWindow,
  tabsContext,
} from './tabs.js'
import { uploadFiles } from './upload.js'

async function createTab() {
  const tab = await createGroupTab()
  return text(`Created tab ${tab.id} in the ccz tab group.`)
}

async function readPage(args) {
  await requireTab(args.tabId)
  return text(
    await readAllFrames(args.tabId, {
      filter: args.filter ?? 'interactive',
      depth: args.depth ?? DEFAULT_READ_DEPTH,
      refId: args.ref_id ?? null,
      maxChars: args.max_chars ?? DEFAULT_READ_CHARS,
    }),
  )
}

async function find(args) {
  await requireTab(args.tabId)
  return text(await findAllFrames(args.tabId, String(args.query ?? '')))
}

async function pageText(args) {
  await requireTab(args.tabId)
  return text(await textAllFrames(args.tabId, MAX_TEXT_CHARS))
}

async function formInput(args) {
  await requireTab(args.tabId)
  const outcome = await withRef(args.tabId, args.ref, 'setValue', args.value)
  const { frameId, ref } = parseRef(args.ref)
  return text(frameId === 0 ? outcome : outcome.replace(ref, args.ref))
}

async function consoleMessages(args) {
  await requireTab(args.tabId)
  return readConsole(args)
}

async function networkRequests(args) {
  await requireTab(args.tabId)
  return readNetwork(args)
}

function notePlan() {
  return text(
    'Plan noted. ccz asks its user for permission itself, so no approval is needed here.',
  )
}

const TOOLS = {
  tabs_context_mcp: args => tabsContext(Boolean(args.createIfEmpty)),
  tabs_create_mcp: createTab,
  tabs_close_mcp: args => closeTab(args.tabId),
  navigate,
  read_page: readPage,
  find,
  get_page_text: pageText,
  form_input: formInput,
  computer,
  javascript_tool: runScript,
  read_console_messages: consoleMessages,
  read_network_requests: networkRequests,
  resize_window: resizeWindow,
  file_upload: uploadFiles,
  demo_read: demoResult,
  update_plan: notePlan,
}

export async function runTool(tool, args) {
  if (UNSUPPORTED_TOOLS.has(tool))
    throw new Error(`${tool} is not supported by the ccz extension.`)
  if (!Object.hasOwn(TOOLS, tool)) throw new Error(`Unknown tool: ${tool}`)
  return TOOLS[tool](args)
}
