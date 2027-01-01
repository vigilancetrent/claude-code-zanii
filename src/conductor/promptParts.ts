import type { ConductorEventFields } from './eventSchema.js'
import type { ModelRequest } from './wireFormat.js'

type PartKind = ConductorEventFields<'prompt_parts'>['parts'][number]['kind']
type PromptPart = { kind: PartKind; name: string; text: string }
type Json = Record<string, unknown>
type NamedText = { name: string; text: string }

export type PromptText = {
  system: string
  tools: NamedText[]
  messages: string
}

const SYSTEM_ROLES = new Set(['system', 'developer'])
const TEXT_FIELDS = ['text', 'content', 'parts', 'output'] as const
const MESSAGE_FIELDS = ['messages', 'input', 'contents'] as const
const SYSTEM_FIELDS = [
  'system',
  'instructions',
  'systemInstruction',
  'system_instruction',
] as const
const PARAGRAPH = '\n\n'
const REST_OF_SYSTEM = 'other'
const FIRST_MESSAGE = 'first_message'

const CHAT_PATH = /(?:\/v\d+)?\/chat\/completions$/
const TOKENIZER_TIMEOUT_MS = 5_000
const TOKENIZER_PARALLEL = 8

function asRecord(value: unknown): Json {
  return typeof value === 'object' && value !== null ? (value as Json) : {}
}

function listAt(source: Json, field: string): unknown[] {
  const value = source[field]
  return Array.isArray(value) ? value : []
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value.map(textOf).filter(Boolean).join(PARAGRAPH)
  }
  if (typeof value !== 'object' || value === null) return ''
  const source = value as Json
  return TEXT_FIELDS.map(field => textOf(source[field]))
    .filter(Boolean)
    .join(PARAGRAPH)
}

function namedTool(tool: unknown): NamedText {
  const definition = asRecord(tool)
  const name = definition.name ?? asRecord(definition.function).name
  return {
    name: String(name ?? definition.type ?? 'tool'),
    text: JSON.stringify(tool),
  }
}

export function readPromptText(body: ModelRequest['body']): PromptText {
  const messages = MESSAGE_FIELDS.flatMap(field => listAt(body, field))
  const isSystem = (message: unknown) =>
    SYSTEM_ROLES.has(String(asRecord(message).role))
  const tools = listAt(body, 'tools').flatMap(tool => {
    const declarations = listAt(asRecord(tool), 'functionDeclarations')
    return declarations.length > 0 ? declarations : [tool]
  })
  return {
    system: textOf([
      ...SYSTEM_FIELDS.map(field => body[field]),
      ...messages.filter(isSystem),
    ]),
    tools: tools.map(namedTool),
    messages: textOf(messages.filter(message => !isSystem(message))),
  }
}

function takeOut(
  kind: PartKind,
  text: string,
  pieces: NamedText[],
): { found: PromptPart[]; rest: string } {
  const found: PromptPart[] = []
  let rest = text
  for (const piece of pieces) {
    const wanted = piece.text.trim()
    const start = wanted === '' ? -1 : rest.indexOf(wanted)
    if (start === -1) continue
    found.push({ kind, name: piece.name, text: wanted })
    rest = rest.slice(0, start) + rest.slice(start + wanted.length)
  }
  return { found, rest }
}

function restPart(kind: PartKind, name: string, text: string): PromptPart[] {
  return text.trim() === '' ? [] : [{ kind, name, text }]
}

export function splitPrompt(
  prompt: PromptText,
  sections: NamedText[],
  memoryFiles: NamedText[],
): PromptPart[] {
  const system = takeOut('section', prompt.system, sections)
  const messages = takeOut('memory', prompt.messages, memoryFiles)
  return [
    ...system.found,
    ...restPart('section', REST_OF_SYSTEM, system.rest),
    ...prompt.tools.map(tool => ({ kind: 'tool' as const, ...tool })),
    ...messages.found,
    ...restPart('message', FIRST_MESSAGE, messages.rest),
  ]
}

export function findTokenizer(modelRequestUrl: string): string | null {
  const url = new URL(modelRequestUrl)
  if (!CHAT_PATH.test(url.pathname)) return null
  url.pathname = url.pathname.replace(CHAT_PATH, '/tokenize')
  url.search = ''
  return url.href
}

function readTokenCount(answer: unknown): number | null {
  const { count, tokens } = asRecord(answer)
  const found = Array.isArray(tokens) ? tokens.length : count
  return Number.isSafeInteger(found) && Number(found) >= 0
    ? Number(found)
    : null
}

async function countOnServer(
  texts: string[],
  request: {
    fetch: typeof fetch
    url: string
    model: string
    authorization: string | null
  },
): Promise<number[] | null> {
  const signal = AbortSignal.timeout(TOKENIZER_TIMEOUT_MS)
  const countOne = async (text: string): Promise<number> => {
    const response = await request.fetch(request.url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        'content-type': 'application/json',
        ...(request.authorization && { authorization: request.authorization }),
      },
      body: JSON.stringify({
        model: request.model,
        prompt: text,
        content: text,
        add_special_tokens: false,
      }),
    })
    const count = response.ok ? readTokenCount(await response.json()) : null
    if (count === null) throw new Error('the server has no usable tokenizer')
    return count
  }
  try {
    const counts = [await countOne(texts[0] ?? '')]
    while (counts.length < texts.length) {
      const next = texts.slice(
        counts.length,
        counts.length + TOKENIZER_PARALLEL,
      )
      counts.push(...(await Promise.all(next.map(countOne))))
    }
    return counts.slice(0, texts.length)
  } catch {
    return null
  }
}

export async function measurePromptParts(
  parts: PromptPart[],
  request: {
    fetch: typeof fetch
    url: string
    model: string
    authorization: string | null
  },
  estimate: (text: string) => number,
): Promise<ConductorEventFields<'prompt_parts'>> {
  const texts = parts.map(part => part.text)
  const tokenizer = findTokenizer(request.url)
  const counted =
    tokenizer && texts.length > 0
      ? await countOnServer(texts, { ...request, url: tokenizer })
      : null
  const tokens = counted ?? texts.map(estimate)
  return {
    parts: parts.map(({ kind, name }, index) => ({
      kind,
      name,
      tokens: tokens[index]!,
    })),
    total_tokens: tokens.reduce((sum, count) => sum + count, 0),
    method: counted ? 'server' : 'estimated',
  }
}
