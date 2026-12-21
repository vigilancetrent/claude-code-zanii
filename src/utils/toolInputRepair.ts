export type ToolInputParse =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; cutOff: boolean; reason: string }

type MalformedToolInput = { raw: string; cutOff: boolean; reason: string }

const MAX_REMEMBERED = 100
const TAIL_CHARS = 200
const PYTHON_LITERALS: Record<string, string> = {
  True: 'true',
  False: 'false',
  None: 'null',
}
const CONTROL_ESCAPES: Record<string, string> = {
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
}

const malformedInputs = new Map<string, MalformedToolInput>()

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return asObject(typeof value === 'string' ? JSON.parse(value) : value)
  } catch {
    return undefined
  }
}

function parseErrorText(text: string): string {
  try {
    JSON.parse(text)
    return 'the arguments are not a JSON object'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function stripCodeFence(text: string): string {
  return /^```(?:json)?\s*\n([\s\S]*?)\n?```$/.exec(text.trim())?.[1] ?? text
}

function escapeControlCharacter(character: string): string {
  return (
    CONTROL_ESCAPES[character] ??
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  )
}

function scan(text: string): { repaired: string; cutOff: boolean } {
  let repaired = ''
  let depth = 0
  let inString = false
  let index = 0
  while (index < text.length) {
    const character = text[index]!
    if (inString) {
      if (character === '\\') {
        repaired += text.slice(index, index + 2)
        index += 2
        continue
      }
      if (character === '"') inString = false
      repaired +=
        character < ' ' ? escapeControlCharacter(character) : character
      index++
      continue
    }
    const word = /^[A-Za-z]+/.exec(text.slice(index, index + 10))?.[0]
    if (word) {
      repaired += PYTHON_LITERALS[word] ?? word
      index += word.length
      continue
    }
    if (character === ',' && /^,\s*[}\]]/.test(text.slice(index))) {
      index++
      continue
    }
    if (character === '"') inString = true
    if (character === '{' || character === '[') depth++
    if (character === '}' || character === ']') depth--
    repaired += character
    index++
    if (depth === 0 && /^[}\]\s]+$/.test(text.slice(index)))
      return { repaired, cutOff: false }
  }
  return { repaired, cutOff: inString || depth > 0 }
}

export function parseToolInput(raw: string): ToolInputParse {
  const direct = parseObject(raw)
  if (direct) return { ok: true, value: direct }
  const text = stripCodeFence(raw)
  const { repaired, cutOff } = scan(text)
  const value = cutOff ? undefined : parseObject(repaired)
  if (value) return { ok: true, value }
  return { ok: false, cutOff, reason: parseErrorText(text) }
}

export function rememberMalformedToolInput(
  toolUseId: string,
  input: MalformedToolInput,
): void {
  if (malformedInputs.size >= MAX_REMEMBERED) {
    const oldest = malformedInputs.keys().next().value
    if (oldest !== undefined) malformedInputs.delete(oldest)
  }
  malformedInputs.set(toolUseId, input)
}

export function takeMalformedToolInputError(
  toolUseId: string,
  toolName: string,
): string | undefined {
  const input = malformedInputs.get(toolUseId)
  if (!input) return undefined
  malformedInputs.delete(toolUseId)
  const advice = input.cutOff
    ? 'They were cut off before the end. If the content is long, send it in smaller steps: create the file with the first part, then add the rest with more edits.'
    : 'Send the call again with one complete, valid JSON object. Inside strings, write a double quote as \\" and a backslash as \\\\.'
  return `The arguments for ${toolName} were not valid JSON, so the tool did not run. Problem: ${input.reason}. ${advice} What you sent ended with: ${input.raw.slice(-TAIL_CHARS)}`
}
