import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  findTokenizer,
  measurePromptParts,
  readPromptText,
  splitPrompt,
} from '../promptParts.js'
import { isSectionChosen, PROMPT_SECTIONS } from '../promptSections.js'

const SYSTEM = 'Prefix line\n\n# Who\nYou are X.\n\n# Safety\nBe careful.'
const USER =
  '<project-instructions>\nContents of CLAUDE.md:\n\nUse tabs.\n</project-instructions>'
const TOOL = { name: 'Read', description: 'Reads a file' }
const SECTIONS = [
  { name: 'identity', text: '\n# Who\nYou are X.' },
  { name: 'safety', text: '# Safety\nBe careful.' },
  { name: 'memory', text: 'not in this request' },
]
const MEMORY = [{ name: 'CLAUDE.md', text: 'Use tabs.\n' }]

const BODIES: [string, Record<string, unknown>][] = [
  [
    'chat',
    {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: USER },
        { role: 'user', content: [{ type: 'text', text: 'Do it.' }] },
      ],
      tools: [{ type: 'function', function: TOOL }],
    },
  ],
  [
    'anthropic',
    {
      system: [{ type: 'text', text: SYSTEM }],
      messages: [
        { role: 'user', content: USER },
        { role: 'user', content: 'Do it.' },
      ],
      tools: [TOOL],
    },
  ],
  [
    'responses',
    {
      instructions: SYSTEM,
      input: [
        { role: 'user', content: [{ type: 'input_text', text: USER }] },
        { role: 'user', content: [{ type: 'input_text', text: 'Do it.' }] },
      ],
      tools: [{ type: 'function', ...TOOL }],
    },
  ],
  [
    'gemini',
    {
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: USER }, { text: 'Do it.' }] }],
      tools: [{ functionDeclarations: [TOOL] }],
    },
  ],
]

function partsOf(body: Record<string, unknown>) {
  return splitPrompt(readPromptText(body), SECTIONS, MEMORY)
}

const CHAT_URL = 'http://127.0.0.1:1/v1/chat/completions'
const requestTo = (url: string, fetchFunction: unknown) => ({
  url,
  model: 'qwen4',
  authorization: 'Bearer key',
  fetch: fetchFunction as typeof fetch,
})
const countCharacters = (text: string) => text.length

describe('the parts of the first request', () => {
  test.each(BODIES)('are named in the %s format', (_format, body) => {
    expect(partsOf(body).map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'section identity',
      'section safety',
      'section other',
      'tool Read',
      'memory CLAUDE.md',
      'message first_message',
    ])
  })

  test('leave no text out and add up to the total', async () => {
    const parts = partsOf(BODIES[0]![1])
    const { system, messages, tools } = readPromptText(BODIES[0]![1])
    const whole = system.length + messages.length + tools[0]!.text.length
    const noTokenizer = async () => new Response('', { status: 404 })
    const measured = await measurePromptParts(
      parts,
      requestTo(CHAT_URL, noTokenizer),
      countCharacters,
    )
    expect(measured.method).toBe('estimated')
    expect(measured.total_tokens).toBe(whole)
    const sum = measured.parts.reduce((total, { tokens }) => total + tokens, 0)
    expect(measured.total_tokens).toBe(sum)
  })

  test.each([
    ['vLLM', (text: string) => ({ count: text.length * 2, max_model_len: 9 })],
    [
      'llama.cpp',
      (text: string) => ({ tokens: Array(text.length * 2).fill(1) }),
    ],
  ])('are counted by the tokenizer of %s', async (_server, answer) => {
    const asked: string[] = []
    const fetchFunction = async (url: string, init: RequestInit) => {
      asked.push(url)
      const body = JSON.parse(String(init.body))
      expect(body.prompt).toBe(body.content)
      return Response.json(answer(body.content))
    }
    const parts = partsOf(BODIES[0]![1])
    const measured = await measurePromptParts(
      parts,
      requestTo(CHAT_URL, fetchFunction),
      countCharacters,
    )
    expect(measured.method).toBe('server')
    expect(measured.parts[0]!.tokens).toBe(parts[0]!.text.length * 2)
    expect(new Set(asked)).toEqual(new Set(['http://127.0.0.1:1/tokenize']))
  })

  test('a server without a tokenizer is asked once', async () => {
    let calls = 0
    const fetchFunction = async () => {
      calls += 1
      return new Response('no', { status: 404 })
    }
    const request = requestTo(CHAT_URL, fetchFunction)
    const parts = partsOf(BODIES[0]![1])
    const measured = await measurePromptParts(parts, request, countCharacters)
    expect(measured.method).toBe('estimated')
    expect(calls).toBe(1)
  })

  test('only the model server is asked', () => {
    expect(findTokenizer('http://h:8000/v1/chat/completions?x=1')).toBe(
      'http://h:8000/tokenize',
    )
    expect(findTokenizer('https://h/llm/v1/chat/completions')).toBe(
      'https://h/llm/tokenize',
    )
    expect(findTokenizer('https://api.anthropic.com/v1/messages')).toBeNull()
  })
})

describe('prompt sections', () => {
  test('every section of the prompt has a published name', () => {
    const source = readFileSync(
      join(import.meta.dir, '..', '..', 'constants', 'prompts.ts'),
      'utf8',
    )
    const names = [
      ...source.matchAll(
        /(?:systemPromptSection|SystemPromptSection|conductorSection)\(\s*'(\w+)'/gi,
      ),
    ].map(match => match[1]!)
    expect(names.length).toBeGreaterThan(20)
    for (const name of names) {
      expect(PROMPT_SECTIONS as readonly string[]).toContain(name)
    }
  })

  test('the safety rules cannot be left out', () => {
    expect(isSectionChosen('memory', null)).toBe(true)
    expect(isSectionChosen('memory', [])).toBe(false)
    expect(isSectionChosen('memory', ['memory'])).toBe(true)
    for (const name of ['identity', 'safety', 'lessons', 'grant_rules']) {
      expect(isSectionChosen(name, [])).toBe(true)
    }
  })
})
