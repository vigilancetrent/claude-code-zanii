import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../../tests/mocks/debug'
import { logMock } from '../../../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { queryModelOpenAI } = await import('../index.js')
const { STREAM_IDLE_TIMEOUT_ENV } = await import('../../streamTimeout.js')
type Options = import('../../claude.js').Options

const encoder = new TextEncoder()
const savedEnv = { ...process.env }

const chunk = (delta: object, finishReason: string | null = null) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion.chunk',
  model: 'local-test',
  choices: [{ index: 0, delta, finish_reason: finishReason }],
})

function sseResponse(chunks: object[], stall: boolean): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const item of chunks)
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(item)}\n\n`))
      if (stall) return
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

async function ask(replies: Response[]) {
  let requests = 0
  const fetchOverride = (async () => {
    const reply = replies[requests++]
    if (!reply) throw new Error('unexpected extra request')
    return reply
  }) as unknown as typeof fetch
  const outputs: any[] = []
  for await (const output of queryModelOpenAI(
    [],
    [] as never,
    [],
    new AbortController().signal,
    {
      model: 'local-test',
      fetchOverride,
      querySource: 'sdk',
    } as unknown as Options,
  ))
    outputs.push(output)
  return {
    requests,
    retryLines: outputs.filter(output => output.type === 'system'),
    assistant: outputs.filter(output => output.type === 'assistant'),
  }
}

beforeEach(() => {
  process.env.OPENAI_API_KEY = 'test-key'
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:9/v1'
  process.env.OPENAI_MODEL = 'local-test'
  delete process.env[STREAM_IDLE_TIMEOUT_ENV]
})

afterEach(() => {
  process.env = { ...savedEnv }
})

describe('queryModelOpenAI stream watchdog', () => {
  test('a healthy stream answers once with no retry line', async () => {
    const result = await ask([
      sseResponse(
        [chunk({ role: 'assistant', content: 'hello' }), chunk({}, 'stop')],
        false,
      ),
    ])
    expect(result.requests).toBe(1)
    expect(result.retryLines).toHaveLength(0)
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].message.content[0].text).toBe('hello')
    expect(result.assistant[0].message.stop_reason).toBe('end_turn')
  })

  test('a stream that stalls is cancelled and asked again', async () => {
    process.env[STREAM_IDLE_TIMEOUT_ENV] = '30'
    const result = await ask([
      sseResponse([chunk({ role: 'assistant', content: 'par' })], true),
      sseResponse(
        [chunk({ role: 'assistant', content: 'whole' }), chunk({}, 'stop')],
        false,
      ),
    ])
    expect(result.requests).toBe(2)
    expect(result.retryLines).toHaveLength(1)
    expect(result.assistant).toHaveLength(1)
    expect(result.assistant[0].message.content[0].text).toBe('whole')
  }, 15_000)
})
