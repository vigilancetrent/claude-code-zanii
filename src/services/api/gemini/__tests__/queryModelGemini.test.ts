import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../../tests/mocks/debug'
import { logMock } from '../../../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { queryModelGemini } = await import('../index.js')
const { GeminiRequestError, streamGeminiGenerateContent } = await import(
  '../client.js'
)
const { STREAM_IDLE_TIMEOUT_ENV } = await import('../../streamTimeout.js')
const { MALFORMED_FUNCTION_CALL_NOTICE } = await import(
  '../../../../../packages/@ant/model-provider/src/providers/gemini/streamAdapter.js'
)
type Options = import('../../claude.js').Options

const MODEL = 'gemini-test-model'
const encoder = new TextEncoder()
const savedEnv = { ...process.env }

type FakeReply = { status?: number; headers?: Record<string, string> } & (
  | { chunks: object[]; stall?: boolean }
  | { body: string }
)

function sseResponse(reply: FakeReply): Response {
  if ('body' in reply)
    return new Response(reply.body, {
      status: reply.status,
      headers: reply.headers,
    })
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of reply.chunks)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      if (!reply.stall) controller.close()
    },
  })
  return new Response(body, { status: 200 })
}

function fakeFetch(replies: FakeReply[]) {
  const requestBodies: Record<string, any>[] = []
  const fetchOverride = (async (_url: unknown, init?: RequestInit) => {
    requestBodies.push(JSON.parse(String(init?.body)))
    const reply = replies[requestBodies.length - 1]
    if (!reply) throw new Error('unexpected extra request')
    return sseResponse(reply)
  }) as unknown as typeof fetch
  return { fetchOverride, requestBodies }
}

const textReply = (text: string, finishReason = 'STOP'): FakeReply => ({
  chunks: [
    {
      candidates: [{ content: { parts: [{ text }] }, finishReason }],
      usageMetadata: {
        promptTokenCount: 100,
        cachedContentTokenCount: 60,
        candidatesTokenCount: 7,
      },
    },
  ],
})

const tooManyRequests: FakeReply = {
  status: 429,
  headers: { 'retry-after': '3' },
  body: JSON.stringify({ error: { message: 'quota exceeded for now' } }),
}

async function ask(replies: FakeReply[], model = MODEL) {
  const { fetchOverride, requestBodies } = fakeFetch(replies)
  const waits: number[] = []
  const outputs: any[] = []
  for await (const output of queryModelGemini(
    [],
    [] as never,
    [],
    new AbortController().signal,
    { model, fetchOverride, querySource: 'sdk' } as unknown as Options,
    { type: 'disabled' },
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
  process.env.GEMINI_API_KEY = 'test-key'
  delete process.env.GEMINI_MODEL
  delete process.env.GEMINI_BASE_URL
  delete process.env.OPENAI_MAX_TOKENS
  delete process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS
  delete process.env[STREAM_IDLE_TIMEOUT_ENV]
})

afterEach(() => {
  process.env = { ...savedEnv }
})

describe('queryModelGemini', () => {
  test('a 429 shows a retry line, honours Retry-After, then answers', async () => {
    const result = await ask([tooManyRequests, textReply('hello')])
    expect(result.requestBodies).toHaveLength(2)
    expect(result.waits).toEqual([3_000])
    expect(result.retryLines[0]).toMatchObject({
      subtype: 'api_error',
      retryInMs: 3_000,
    })
    expect(textOf(result.assistant[0])).toBe('hello')
  })

  test('a 429 that never clears ends the turn with a rate limit error', async () => {
    const result = await ask(Array(8).fill(tooManyRequests))
    expect(result.requestBodies).toHaveLength(4)
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0]).toMatchObject({
      isApiErrorMessage: true,
      error: 'rate_limit',
    })
    expect(textOf(result.assistant[0])).toContain('quota exceeded for now')
  })

  test('sends a max output tokens value', async () => {
    process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = '4321'
    const result = await ask([textReply('hello')])
    expect(result.requestBodies[0]?.generationConfig.maxOutputTokens).toBe(4321)
  })

  test('drops the max output tokens value once if the server rejects it', async () => {
    const result = await ask(
      [
        {
          status: 400,
          body: JSON.stringify({
            error: { message: 'maxOutputTokens must be below 8193' },
          }),
        },
        textReply('hello'),
      ],
      'gemini-small-output-model',
    )
    expect(
      result.requestBodies[0]?.generationConfig.maxOutputTokens,
    ).toBeGreaterThan(0)
    expect(
      result.requestBodies[1]?.generationConfig.maxOutputTokens,
    ).toBeUndefined()
    expect(textOf(result.assistant[0])).toBe('hello')
  })

  test('counts input, cached and output tokens on the reply', async () => {
    const result = await ask([textReply('hello')])
    expect(result.assistant[0].message.usage).toMatchObject({
      input_tokens: 40,
      cache_read_input_tokens: 60,
      output_tokens: 7,
    })
    expect(result.assistant[0].message.stop_reason).toBe('end_turn')
  })

  test('a length stop gives the stop reason that starts the continuation', async () => {
    const result = await ask([textReply('half an ans', 'MAX_TOKENS')])
    expect(result.assistant[0].message.stop_reason).toBe('max_tokens')
    expect(result.assistant[1]).toMatchObject({
      isApiErrorMessage: true,
      apiError: 'max_output_tokens',
    })
  })

  test('a malformed function call reaches the lost tool call guard, not a normal end', async () => {
    const result = await ask([
      {
        chunks: [{ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }],
      },
    ])
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].message.stop_reason).toBe('tool_use')
    expect(result.assistant[0].message.content).toHaveLength(1)
    expect(textOf(result.assistant[0])).toBe(MALFORMED_FUNCTION_CALL_NOTICE)
  })

  test('a safety stop tells the user the provider refused', async () => {
    const result = await ask([textReply('I', 'SAFETY')])
    const refusal = result.assistant.at(-1)
    expect(refusal.isApiErrorMessage).toBe(true)
    expect(refusal.errorDetails).toBe('refusal')
    expect(textOf(refusal)).toContain('safety filter')
  })

  test('a blocked prompt tells the user the provider refused', async () => {
    const result = await ask([
      { chunks: [{ promptFeedback: { blockReason: 'SAFETY' } }] },
    ])
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].errorDetails).toBe('refusal')
  })

  test('a stream that stalls is cancelled and asked again', async () => {
    process.env[STREAM_IDLE_TIMEOUT_ENV] = '30'
    const stalled: FakeReply = {
      chunks: [{ candidates: [{ content: { parts: [{ text: 'par' }] } }] }],
      stall: true,
    }
    const result = await ask([stalled, textReply('whole answer')])
    expect(result.requestBodies).toHaveLength(2)
    expect(result.retryLines).toHaveLength(1)
    expect(result.assistant).toHaveLength(1)
    expect(textOf(result.assistant[0])).toBe('whole answer')
  })

  test('a stream that stalls every time ends with a clear message', async () => {
    process.env[STREAM_IDLE_TIMEOUT_ENV] = '30'
    const stalled: FakeReply = {
      chunks: [{ candidates: [{ content: { parts: [{ text: 'par' }] } }] }],
      stall: true,
    }
    const result = await ask([stalled, stalled, stalled])
    expect(result.requestBodies).toHaveLength(2)
    expect(result.assistant).toHaveLength(1)
    expect(textOf(result.assistant[0])).toContain('sent no data for')
  })
})

describe('streamGeminiGenerateContent', () => {
  const body = { contents: [] }

  test('a failed response carries its status and headers for the retry rules', async () => {
    const { fetchOverride } = fakeFetch([tooManyRequests])
    const reading = streamGeminiGenerateContent({
      model: MODEL,
      body,
      signal: new AbortController().signal,
      fetchOverride,
    }).next()
    const failure = await reading.catch(error => error)
    expect(failure).toBeInstanceOf(GeminiRequestError)
    expect(failure.status).toBe(429)
    expect(failure.headers.get('retry-after')).toBe('3')
  })

  test('a fetch that never answers times out and cancels the request', async () => {
    let requestSignal: AbortSignal | undefined
    const fetchOverride = ((_url: unknown, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined
      return new Promise<Response>(() => {})
    }) as unknown as typeof fetch
    const reading = streamGeminiGenerateContent({
      model: MODEL,
      body,
      signal: new AbortController().signal,
      fetchOverride,
      timeLimits: { firstDataMs: 20, idleMs: 5000 },
    }).next()
    await expect(reading).rejects.toThrow('timed out')
    expect(requestSignal?.aborted).toBe(true)
  })
})
