import type { Tool } from '../../Tool.js'
import { parseToolInputWithRepair } from '../../utils/toolInputCoercion.js'

export function isConcurrencySafeCall(
  tool: Tool | undefined,
  input: unknown,
): boolean {
  if (!tool) return false
  const { parsed } = parseToolInputWithRepair(
    tool.name,
    tool.inputSchema,
    input,
  )
  if (!parsed.success) return false
  try {
    return Boolean(tool.isConcurrencySafe(parsed.data))
  } catch {
    return false
  }
}
