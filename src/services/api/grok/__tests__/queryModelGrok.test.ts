import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../../tests/mocks/debug'
import { logMock } from '../../../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { queryModelGrok } = await import('../index.js')
const { STREAM_IDLE_TIMEOUT_ENV } = await import('../../streamTimeout.js')
type Options = import('../../claude.js').Options

const encoder = new TextEncoder()
const savedEnv = { ...process.env }

type FakeReply =
  | { status: number; headers?: Record<string, string>; body: string }
  | { chunks: object[]; stall?: boolean }

function response(reply: FakeReply): Response {
  if ('body' in reply)
    return new Response(reply.body, {
      status: reply.status,
      headers: { 'content-type': 'application/json', ...reply.headers },
    })
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of reply.chunks)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      if (reply.stall) return
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function fakeFetch(replies: FakeReply[]) {
  const requestBodies: Record<string, any>[] = []
  const fetchOverride = (async (_url: unknown, init?: RequestInit) => {
    requestBodies.push(JSON.parse(String(init?.body)))
    const reply = replies[requestBodies.length - 1]
    if (!reply) throw new Error('unexpected extra request')
    return response(reply)
  }) as unknown as typeof fetch
  return { fetchOverride, requestBodies }
}

const chunk = (delta: object, finishReason: string | null = null) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion.chunk',
  model: 'grok-test',
  choices: [{ index: 0, delta, finish_reason: finishReason }],
})

const textReply = (text: string, finishReason = 'stop'): FakeReply => ({
  chunks: [
    chunk({ role: 'assistant', content: text }),
    chunk({}, finishReason),
    {
      ...chunk({}),
      choices: [],
      usage: { prompt_tokens: 50, completion_tokens: 9, total_tokens: 59 },
    },
  ],
})

const tooManyRequests: FakeReply = {
  status: 429,
  headers: { 'retry-after': '4' },
  body: JSON.stringify({ error: { message: 'slow down' } }),
}

async function ask(replies: FakeReply[]) {
  const { fetchOverride, requestBodies } = fakeFetch(replies)
  const waits: number[] = []
  const outputs: any[] = []
  for await (const output of queryModelGrok(
    [],
    [] as never,
    [],
    new AbortController().signal,
    {
      model: 'grok-test',
      fetchOverride,
      querySource: 'sdk',
    } as unknown as Options,
    async ms => {
      waits.push(ms)
    },
  ))
    outputs.push(output)
  return {
    requestBodies,
    waits,
    retryLines: outputs.filter(output => output.type === 'system'),
    assistant: outputs.filter(output => output.type === 'assistant'),
  }
}

const textOf = (message: any): string => message.message.content[0].text

beforeEach(() => {
  process.env.GROK_API_KEY = 'test-key'
  process.env.GROK_MODEL = 'grok-test'
  delete process.env.GROK_BASE_URL
  delete process.env.OPENAI_MAX_TOKENS
  delete process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS
  delete process.env[STREAM_IDLE_TIMEOUT_ENV]
})

afterEach(() => {
  process.env = { ...savedEnv }
})

describe('queryModelGrok', () => {
  test('a 429 shows a retry line, honours Retry-After, then answers', async () => {
    const result = await ask([tooManyRequests, textReply('hello')])
    expect(result.requestBodies).toHaveLength(2)
    expect(result.waits).toEqual([4_000])
    expect(result.retryLines[0]).toMatchObject({ subtype: 'api_error' })
    expect(textOf(result.assistant[0])).toBe('hello')
  })

  test('a 503 that never clears ends the turn with an error after six tries', async () => {
    const busy: FakeReply = {
      status: 503,
      body: '{"error":{"message":"busy"}}',
    }
    const result = await ask(Array(8).fill(busy))
    expect(result.requestBodies).toHaveLength(6)
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].isApiErrorMessage).toBe(true)
  })

  test('sends a max output tokens value', async () => {
    process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = '4321'
    const result = await ask([textReply('hello')])
    expect(result.requestBodies[0]?.max_tokens).toBe(4321)
  })

  test('puts the stop reason and token counts on the reply', async () => {
    const result = await ask([textReply('hello')])
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].message.stop_reason).toBe('end_turn')
    expect(result.assistant[0].message.usage).toMatchObject({
      input_tokens: 50,
      output_tokens: 9,
    })
  })

  test('a length stop gives the stop reason that starts the continuation', async () => {
    const result = await ask([textReply('half an ans', 'length')])
    expect(result.assistant[0].message.stop_reason).toBe('max_tokens')
    expect(result.assistant[1]).toMatchObject({
      isApiErrorMessage: true,
      apiError: 'max_output_tokens',
    })
  })

  test('a stream that stalls is cancelled and asked again', async () => {
    process.env[STREAM_IDLE_TIMEOUT_ENV] = '30'
    const stalled: FakeReply = {
      chunks: [chunk({ role: 'assistant', content: 'par' })],
      stall: true,
    }
    const result = await ask([stalled, textReply('whole answer')])
    expect(result.requestBodies).toHaveLength(2)
    expect(result.retryLines).toHaveLength(1)
    expect(result.assistant).toHaveLength(1)
    expect(textOf(result.assistant[0])).toBe('whole answer')
  })
})
