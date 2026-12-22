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

function parseActions(raw: unknown): BatchAction[] | string {
  if (!Array.isArray(raw) || raw.length === 0)
    return 'actions must be a list with at least one action'
  if (raw.length > MAX_BATCH_ACTIONS)
    return `a batch holds at most ${MAX_BATCH_ACTIONS} actions, this one has ${raw.length}`
  const actions: BatchAction[] = []
  for (const [index, item] of raw.entries()) {
    const action = item as Partial<BatchAction> | null
    if (!action || typeof action.name !== 'string')
      return `action ${index + 1} has no tool name`
    if (NOT_BATCHABLE.has(action.name))
      return `action ${index + 1}: ${action.name} cannot run inside a batch`
    const args = action.arguments ?? {}
    if (typeof args !== 'object' || Array.isArray(args))
      return `action ${index + 1}: arguments must be an object`
    actions.push({ name: action.name, arguments: args })
  }
  return actions
}

export async function runBatch(
  rawActions: unknown,
  callTool: ToolCaller,
): Promise<CallToolResult> {
  const actions = parseActions(rawActions)
  if (typeof actions === 'string') return failure(actions)
  const content: CallToolResult['content'] = []
  for (const [index, action] of actions.entries()) {
    const step = index + 1
    const result = await callTool(action.name, action.arguments)
    content.push({ type: 'text', text: `[${step}] ${action.name}` })
    content.push(...result.content)
    if (!result.isError) continue
    const skipped = actions.length - step
    content.push({
      type: 'text',
      text: `Stopped: step ${step} failed. ${skipped} later step${skipped === 1 ? ' was' : 's were'} not run.`,
    })
    return { content, isError: true }
  }
  return { content }
}
