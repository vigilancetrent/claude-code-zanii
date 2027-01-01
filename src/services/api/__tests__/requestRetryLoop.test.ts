import { describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../tests/mocks/debug'
import { logMock } from '../../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { withRequestRetry } = await import('../requestRetryLoop.js')
const { StreamTimeoutError } = await import('../streamTimeout.js')
type RequestOutput = import('../requestRetryLoop.js').RequestOutput

const reply = {
  type: 'assistant',
  message: { content: [{ type: 'text', text: 'done' }] },
} as unknown as RequestOutput
const partialText = {
  type: 'stream_event',
  event: { type: 'content_block_delta' },
} as unknown as RequestOutput

function statusError(status: number, retryAfter?: string): Error {
  return Object.assign(new Error(`status ${status}`), {
    status,
    headers: { get: () => retryAfter ?? null },
  })
}

function requestsThatFail(failures: unknown[], beforeFailing?: RequestOutput) {
  let sent = 0
  return {
    sentCount: () => sent,
    send: async function* (): AsyncGenerator<RequestOutput, void> {
      const failure = failures[sent++]
      if (failure === undefined) {
        yield reply
        return
      }
      if (beforeFailing) yield beforeFailing
      throw failure
    },
  }
}

async function run(requests: ReturnType<typeof requestsThatFail>) {
  const waits: number[] = []
  const outputs: RequestOutput[] = []
  for await (const output of withRequestRetry(
    'Test',
    new AbortController().signal,
    requests.send,
    async ms => {
      waits.push(ms)
    },
  ))
    outputs.push(output)
  return { waits, outputs }
}

describe('withRequestRetry', () => {
  test('a 429 shows a retry line, waits as the server asked, then succeeds', async () => {
    const requests = requestsThatFail([statusError(429, '7')])
    const { waits, outputs } = await run(requests)
    expect(requests.sentCount()).toBe(2)
    expect(waits).toEqual([7_000])
    expect(outputs[0]).toMatchObject({
      type: 'system',
      subtype: 'api_error',
      retryInMs: 7_000,
      retryAttempt: 1,
    })
    expect(outputs[1]).toBe(reply)
  })

  test('a 429 that never clears ends with a rate limit error after four tries', async () => {
    const requests = requestsThatFail(Array(10).fill(statusError(429)))
    const { waits, outputs } = await run(requests)
    expect(requests.sentCount()).toBe(4)
    expect(waits).toEqual([2_000, 4_000, 8_000])
    expect(outputs.at(-1)).toMatchObject({
      type: 'assistant',
      isApiErrorMessage: true,
      error: 'rate_limit',
    })
  })

  test('a 503 is tried six times', async () => {
    const requests = requestsThatFail(Array(10).fill(statusError(503)))
    await run(requests)
    expect(requests.sentCount()).toBe(6)
  })

  test('a connection failure before the first byte is retried', async () => {
    const requests = requestsThatFail([
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
      }),
    ])
    const { outputs } = await run(requests)
    expect(requests.sentCount()).toBe(2)
    expect(outputs.at(-1)).toBe(reply)
  })

  test('a stalled stream is retried once even after partial text arrived', async () => {
    const requests = requestsThatFail(
      [new StreamTimeoutError(120_000, true)],
      partialText,
    )
    const { outputs } = await run(requests)
    expect(requests.sentCount()).toBe(2)
    expect(outputs.at(-1)).toBe(reply)
  })

  test('a stream that keeps stalling ends with a message that names the cause', async () => {
    const stalled = new StreamTimeoutError(120_000, true)
    const requests = requestsThatFail([stalled, stalled, stalled])
    const { outputs } = await run(requests)
    expect(requests.sentCount()).toBe(2)
    const last = outputs.at(-1) as unknown as {
      isApiErrorMessage: boolean
      message: { content: { text: string }[] }
    }
    expect(last.isApiErrorMessage).toBe(true)
    expect(last.message.content[0]?.text).toContain(
      'sent no data for 120 seconds',
    )
  })

  test('a bad request is not retried', async () => {
    const requests = requestsThatFail([statusError(400), statusError(400)])
    const { waits, outputs } = await run(requests)
    expect(requests.sentCount()).toBe(1)
    expect(waits).toEqual([])
    expect(outputs).toHaveLength(1)
  })

  test('a failure after the reply was delivered is not retried', async () => {
    const requests = requestsThatFail([statusError(503)], reply)
    await run(requests)
    expect(requests.sentCount()).toBe(1)
  })
})
