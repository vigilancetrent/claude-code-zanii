import { randomUUID } from 'crypto'
import type { Tools } from '../../../Tool.js'
import { findToolByName } from '../../../Tool.js'
import { parseToolInput } from '../../../utils/toolInputRepair.js'
import { resolveToolName } from '../../../utils/toolNames.js'

type Block = Record<string, unknown>
type WrittenCall = { name: string; input: Record<string, unknown> }

const CALLS_AT_END =
  /(?:<tool_call>\s*[\s\S]*?\s*<\/tool_call>\s*|<function=[\w.-]+>[\s\S]*?<\/function>\s*(?:<\/tool_call>\s*)?)+$/
const ONE_CALL =
  /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>|<function=([\w.-]+)>([\s\S]*?)<\/function>/g
const PARAMETER = /<parameter=([\w.-]+)>\n?([\s\S]*?)\n?<\/parameter>/g

function readJsonCall(text: string): WrittenCall | undefined {
  const parsed = parseToolInput(text)
  if (!parsed.ok) return undefined
  const { name, arguments: input, parameters } = parsed.value
  const values = input ?? parameters ?? {}
  const object = typeof values === 'string' ? parseToolInput(values) : undefined
  if (typeof name !== 'string') return undefined
  if (object) return object.ok ? { name, input: object.value } : undefined
  return typeof values === 'object' && !Array.isArray(values)
    ? { name, input: values as Record<string, unknown> }
    : undefined
}

function readTagCall(name: string, body: string): WrittenCall {
  return {
    name,
    input: Object.fromEntries(
      [...body.matchAll(PARAMETER)].map(match => [match[1]!, match[2]!]),
    ),
  }
}

function isInsideCodeBlock(textBefore: string): boolean {
  return (textBefore.match(/^\s*```/gm)?.length ?? 0) % 2 === 1
}

function readCalls(text: string, tools: Tools): WrittenCall[] | undefined {
  const calls: WrittenCall[] = []
  for (const match of text.matchAll(ONE_CALL)) {
    const call = match[1]
      ? readJsonCall(match[1])
      : readTagCall(match[2]!, match[3]!)
    if (!call) return undefined
    const name = resolveToolName(tools, call.name)
    if (!findToolByName(tools, name)) return undefined
    calls.push({ ...call, name })
  }
  return calls.length ? calls : undefined
}

export function recoverToolCallsFromText(
  blocks: Block[],
  tools: Tools,
): Block[] | undefined {
  if (blocks.some(block => block.type === 'tool_use')) return undefined
  const index = blocks.findLastIndex(block => block.type === 'text')
  const text = String(blocks[index]?.text ?? '')
  const found = CALLS_AT_END.exec(text)
  if (!found || isInsideCodeBlock(text.slice(0, found.index))) return undefined
  const calls = readCalls(found[0], tools)
  if (!calls) return undefined
  const before = text.slice(0, found.index).trimEnd()
  return [
    ...blocks.slice(0, index),
    ...(before ? [{ ...blocks[index], text: before }] : []),
    ...calls.map(call => ({
      type: 'tool_use',
      id: `toolu_${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      name: call.name,
      input: JSON.stringify(call.input),
    })),
  ]
}
