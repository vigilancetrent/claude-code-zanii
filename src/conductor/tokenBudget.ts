import {
  estimateTokens,
  lowerOutputCap,
  type ModelRequest,
} from './wireFormat.js'

export const MIN_OUTPUT_TOKENS = 1_000
export const DEFAULT_OUTPUT_RESERVE = 64_000

export type Reservation = {
  inputTokens: number
  total: number
  body: string | null
}

type WaitingRequest = {
  request: ModelRequest
  inputTokens: number
  answer: (reservation: Reservation | null) => void
}

export type TokenBudget = {
  reserve: (
    request: ModelRequest,
    signal?: AbortSignal | null,
  ) => Promise<Reservation | null>
  settle: (reservation: Reservation, tokensUsed: number) => void
  close: () => void
  isClosed: () => boolean
  isLimitReached: () => boolean
  overrunTokens: () => number
}

function abortError(): DOMException {
  return new DOMException('The request was aborted.', 'AbortError')
}

export function createTokenBudget(options: {
  limitTokens: number | null
  onLimitReached: () => void
}): TokenBudget {
  const { limitTokens } = options
  let usedTokens = 0
  let reservedTokens = 0
  let openReservations = 0
  let isClosed = false
  let limitReached = false
  let waiting: WaitingRequest[] = []

  function book(
    inputTokens: number,
    outputTokens: number,
    body: string | null,
  ): Reservation {
    const total = inputTokens + outputTokens
    openReservations += 1
    reservedTokens += total
    return { inputTokens, total, body }
  }

  function tryToBook(next: WaitingRequest): Reservation | null {
    if (limitTokens === null) return book(0, 0, null)
    const { request, inputTokens } = next
    const wantedOutput = request.outputCap ?? DEFAULT_OUTPUT_RESERVE
    const outputLeft = limitTokens - usedTokens - reservedTokens - inputTokens
    if (outputLeft < MIN_OUTPUT_TOKENS) return null
    if (outputLeft >= wantedOutput) return book(inputTokens, wantedOutput, null)
    if (openReservations > 0 || request.isSigned) return null
    return book(inputTokens, outputLeft, lowerOutputCap(request, outputLeft))
  }

  function close(): void {
    isClosed = true
    for (const next of waiting.splice(0)) next.answer(null)
  }

  function serveWaiting(): void {
    while (waiting.length > 0) {
      const next = waiting[0]!
      const reservation = tryToBook(next)
      if (reservation) {
        waiting.shift()
        next.answer(reservation)
        continue
      }
      if (openReservations > 0) return
      limitReached = true
      close()
      options.onLimitReached()
    }
  }

  return {
    async reserve(request, signal) {
      if (isClosed) return null
      if (signal?.aborted) throw abortError()
      return new Promise((resolve, reject) => {
        const next: WaitingRequest = {
          request,
          inputTokens:
            limitTokens === null ? 0 : Math.ceil(estimateTokens(request.body)),
          answer(reservation) {
            signal?.removeEventListener('abort', stopWaiting)
            resolve(reservation)
          },
        }
        function stopWaiting(): void {
          waiting = waiting.filter(other => other !== next)
          reject(abortError())
          serveWaiting()
        }
        signal?.addEventListener('abort', stopWaiting, { once: true })
        waiting.push(next)
        serveWaiting()
      })
    },
    settle(reservation, tokensUsed) {
      openReservations -= 1
      reservedTokens -= reservation.total
      usedTokens += tokensUsed
      serveWaiting()
    },
    close,
    isClosed: () => isClosed,
    isLimitReached: () => limitReached,
    overrunTokens: () =>
      limitTokens === null ? 0 : Math.max(0, usedTokens - limitTokens),
  }
}
