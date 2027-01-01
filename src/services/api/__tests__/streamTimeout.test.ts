import { describe, expect, test } from 'bun:test'
import { retryDelayMs } from '../openai/requestRetry.js'
import {
  DEFAULT_FIRST_DATA_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  STREAM_IDLE_TIMEOUT_ENV,
  StreamTimeoutError,
  startTimedRequest,
  streamTimeLimits,
  withStreamTimeouts,
} from '../streamTimeout.js'

const never = new Promise<never>(() => {})
const firstTry = { tries: 1, elapsedMs: 0, unattended: false }

async function* chunksThenStall(chunks: string[]): AsyncGenerator<string> {
  yield* chunks
  await never
}

async function* chunksThenEnd(chunks: string[]): AsyncGenerator<string> {
  yield* chunks
}

async function readAll(stream: AsyncIterable<string>): Promise<string[]> {
  const received: string[] = []
  for await (const chunk of stream) received.push(chunk)
  return received
}

describe('streamTimeLimits', () => {
  test('defaults to 600 seconds between chunks and 600 seconds to first data', () => {
    expect(streamTimeLimits({})).toEqual({
      firstDataMs: DEFAULT_FIRST_DATA_TIMEOUT_MS,
      idleMs: DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    })
    expect(DEFAULT_STREAM_IDLE_TIMEOUT_MS).toBe(600_000)
  })

  test('reads the idle limit from its env variable and ignores bad values', () => {
    expect(streamTimeLimits({ [STREAM_IDLE_TIMEOUT_ENV]: '5000' }).idleMs).toBe(
      5000,
    )
    expect(streamTimeLimits({ [STREAM_IDLE_TIMEOUT_ENV]: '0' }).idleMs).toBe(0)
    expect(streamTimeLimits({ [STREAM_IDLE_TIMEOUT_ENV]: 'soon' }).idleMs).toBe(
      DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    )
    expect(streamTimeLimits({ API_TIMEOUT_MS: '900' }).firstDataMs).toBe(900)
  })
})

describe('withStreamTimeouts', () => {
  test('passes a healthy stream through unchanged', async () => {
    const request = startTimedRequest(new AbortController().signal)
    const received = await readAll(
      withStreamTimeouts(chunksThenEnd(['a', 'b']), request, {
        firstDataMs: 1000,
        idleMs: 1000,
      }),
    )
    expect(received).toEqual(['a', 'b'])
    expect(request.signal.aborted).toBe(false)
  })

  test('a stream that stalls after data is cancelled and fails as a timeout', async () => {
    const request = startTimedRequest(new AbortController().signal)
    const received: string[] = []
    let failure: unknown
    try {
      for await (const chunk of withStreamTimeouts(
        chunksThenStall(['a']),
        request,
        { firstDataMs: 5000, idleMs: 20 },
      ))
        received.push(chunk)
    } catch (error) {
      failure = error
    }
    expect(received).toEqual(['a'])
    expect(failure).toBeInstanceOf(StreamTimeoutError)
    expect((failure as Error).message).toContain(STREAM_IDLE_TIMEOUT_ENV)
    expect(request.signal.aborted).toBe(true)
  })

  test('a stream that never sends data fails on the first data limit', async () => {
    const request = startTimedRequest(new AbortController().signal)
    const reading = readAll(
      withStreamTimeouts(chunksThenStall([]), request, {
        firstDataMs: 20,
        idleMs: 5000,
      }),
    )
    await expect(reading).rejects.toThrow('API_TIMEOUT_MS')
    expect(request.signal.aborted).toBe(true)
  })

  test('an idle limit of zero turns the check off', async () => {
    const request = startTimedRequest(new AbortController().signal)
    const stream = withStreamTimeouts(chunksThenStall(['a']), request, {
      firstDataMs: 5000,
      idleMs: 0,
    })
    expect((await stream.next()).value).toBe('a')
    const outcome = await Promise.race([
      stream.next().then(() => 'ended'),
      new Promise(resolve => setTimeout(resolve, 60, 'still waiting')),
    ])
    expect(outcome).toBe('still waiting')
  })

  test('the request signal follows the caller signal', () => {
    const caller = new AbortController()
    const request = startTimedRequest(caller.signal)
    caller.abort()
    expect(request.signal.aborted).toBe(true)
  })

  test('a stream timeout is retried once and then given up', () => {
    const stalled = new StreamTimeoutError(120_000, true)
    expect(retryDelayMs(stalled, firstTry)).toBe(2_000)
    expect(retryDelayMs(stalled, { ...firstTry, tries: 2 })).toBeUndefined()
  })
})
