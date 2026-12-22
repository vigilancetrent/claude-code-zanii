import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

export const MAX_BATCH_ACTIONS = 20
const NOT_BATCHABLE = new Set([
  'browser_batch',
  'set_permission_mode',
  'switch_browser',
])

type BatchAction = { name: string; arguments: Record<string, unknown> }
type ToolCaller = (
  name: string,
  args: Record<string, unknown>,
) => Promise<CallToolResult>

function failure(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function argumentsOf(action: Record<string, unknown>): Record<string, unknown> {
  const nested = action.arguments ?? action.params ?? action.input
  if (isRecord(nested)) return nested
  const { name: _name, tool: _tool, type: _type, ...inline } = action
  return inline
}

function parseActions(raw: unknown, tabId: unknown): BatchAction[] | string {
  if (!Array.isArray(raw) || raw.length === 0)
    return 'actions must be a list with at least one action'
  if (raw.length > MAX_BATCH_ACTIONS)
    return `a batch holds at most ${MAX_BATCH_ACTIONS} actions, this one has ${raw.length}`
  const actions: BatchAction[] = []
  for (const [index, item] of raw.entries()) {
    const name = isRecord(item)
      ? (item.name ?? item.tool ?? item.type)
      : undefined
    if (!isRecord(item) || typeof name !== 'string')
      return `action ${index + 1} has no tool name. Each action is {"name": "navigate", "arguments": {...}}`
    if (NOT_BATCHABLE.has(name))
      return `action ${index + 1}: ${name} cannot run inside a batch`
    const args = argumentsOf(item)
    actions.push({
      name,
      arguments:
        tabId === undefined || 'tabId' in args ? args : { ...args, tabId },
    })
  }
  return actions
}

export async function runBatch(
  rawActions: unknown,
  callTool: ToolCaller,
  tabId?: unknown,
): Promise<CallToolResult> {
  const actions = parseActions(rawActions, tabId)
  if (typeof actions === 'string') return failure(actions)
  const content: CallToolResult['content'] = []
  for (const [index, action] of actions.entries()) {
    const step = index + 1
    const result = await callTool(action.name, action.arguments)
    if (!result.isError) {
      content.push({ type: 'text', text: `[${step}] ${action.name}` })
      content.push(...result.content)
      continue
    }
    const skipped = actions.length - step
    const reason = result.content
      .map(item => (item.type === 'text' ? item.text : ''))
      .join(' ')
      .trim()
    content.push({
      type: 'text',
      text: `[${step}] ${action.name} failed: ${reason} Stopped here. ${skipped} later step${skipped === 1 ? ' was' : 's were'} not run.`,
    })
    return { content, isError: true }
  }
  return { content }
}
