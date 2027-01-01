export const STREAM_IDLE_TIMEOUT_ENV = 'CLAUDE_PROVIDER_STREAM_IDLE_TIMEOUT_MS'
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 600_000
export const DEFAULT_FIRST_DATA_TIMEOUT_MS = 600_000
const MAX_TIMER_MS = 2_147_483_647

export type StreamTimeLimits = {
  firstDataMs: number
  idleMs: number
}

export class StreamTimeoutError extends Error {
  constructor(waitedMs: number, gotData: boolean) {
    const seconds = Math.round(waitedMs / 1000)
    super(
      gotData
        ? `The response stream timed out: the model server sent no data for ${seconds} seconds. Check the server, or raise ${STREAM_IDLE_TIMEOUT_ENV} (0 turns this check off).`
        : `The request timed out: the model server sent no data in the first ${seconds} seconds. Check the server, or raise API_TIMEOUT_MS.`,
    )
    this.name = 'StreamTimeoutError'
  }
}

function readMilliseconds(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(parsed, MAX_TIMER_MS)
}

export function streamTimeLimits(
  env: Record<string, string | undefined> = process.env,
): StreamTimeLimits {
  return {
    firstDataMs:
      readMilliseconds(env.API_TIMEOUT_MS, DEFAULT_FIRST_DATA_TIMEOUT_MS) ||
      DEFAULT_FIRST_DATA_TIMEOUT_MS,
    idleMs: readMilliseconds(
      env[STREAM_IDLE_TIMEOUT_ENV],
      DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    ),
  }
}

const TIMED_OUT = Symbol('timed out')

async function nextOrTimeout<T>(
  next: Promise<IteratorResult<T>>,
  limitMs: number,
): Promise<IteratorResult<T> | typeof TIMED_OUT> {
  if (limitMs <= 0) return next
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>(resolve => {
    timer = setTimeout(resolve, limitMs, TIMED_OUT)
  })
  try {
    return await Promise.race([next, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function ignoreRejection(promise: Promise<unknown> | undefined): void {
  promise?.catch(() => {})
}

export type TimedRequest = {
  signal: AbortSignal
  cancel: () => void
}

export function startTimedRequest(signal: AbortSignal): TimedRequest {
  const watchdog = new AbortController()
  return {
    signal: AbortSignal.any([signal, watchdog.signal]),
    cancel: () => watchdog.abort(),
  }
}

export async function* withStreamTimeouts<T>(
  stream: AsyncIterable<T>,
  request: TimedRequest,
  limits: StreamTimeLimits = streamTimeLimits(),
): AsyncGenerator<T, void> {
  const iterator = stream[Symbol.asyncIterator]()
  let gotData = false
  try {
    while (true) {
      const limitMs = gotData ? limits.idleMs : limits.firstDataMs
      const next = iterator.next()
      const result = await nextOrTimeout(next, limitMs)
      if (result === TIMED_OUT) {
        ignoreRejection(next)
        request.cancel()
        throw new StreamTimeoutError(limitMs, gotData)
      }
      if (result.done) return
      gotData = true
      yield result.value
    }
  } finally {
    ignoreRejection(iterator.return?.())
  }
}
