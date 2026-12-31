import { randomUUID } from 'crypto'
import type { ConductorEventFields, RequestErrorKind } from './eventSchema.js'
import {
  readRequestOrigin,
  removeSourceHeaders,
  type RequestOrigin,
} from './requestSource.js'
import {
  type AnswerFacts,
  classifyHttpError,
  createAnswerReader,
  emptyAnswerFacts,
  estimateAnswerTokens,
  estimateTokens,
  lowerOutputCap,
  type ModelRequest,
  readModelRequest,
} from './wireFormat.js'

type RequestFields = ConductorEventFields<'request'>
type FinalFields = ConductorEventFields<'final'>
type RequestTotals = Pick<
  FinalFields,
  | 'requests'
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_read_tokens'
  | 'cache_write_tokens'
  | 'tokens_status'
  | 'cost_micros'
  | 'cost_status'
  | 'limit_overrun_tokens'
>

export type PriceLookup = (model: string, facts: AnswerFacts) => number | null
export type MainAnswer = {
  ok: boolean
  errorKind: RequestErrorKind | null
  isRefused: boolean
}

export type RequestLedger = {
  wrapFetch: (base: typeof fetch) => typeof fetch
  refuseNewRequests: () => void
  settleOpenRequests: () => void
  waitForOpenRequests: (timeoutMs?: number) => Promise<void>
  totals: () => RequestTotals
  lastMainAnswer: () => MainAnswer | null
  isLimitReached: () => boolean
}

export const MIN_OUTPUT_TOKENS = 1_000
export const DEFAULT_OUTPUT_RESERVE = 64_000
export const REFUSED_REQUEST_MESSAGE =
  'This Conductor job sends no more model requests.'
const REFUSED_REQUEST_STATUS = 400
const CLIENT_TIMEOUT_HEADER = 'x-stainless-timeout'
const CLIENT_TIMEOUT_MS = 600_000

type TokenField =
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_read_tokens'
  | 'cache_write_tokens'

type Reservation = { inputTokens: number; total: number; body: string | null }

type OpenRequest = {
  reader: ReturnType<typeof createAnswerReader> | null
  settle: (failure: RequestErrorKind | null) => void
}

function sumKnown(
  records: RequestFields[],
  field: TokenField | 'cost_micros',
): number | null {
  if (records.length === 0) return 0
  const known = records
    .map(record => record[field])
    .filter(value => value !== null)
  if (known.length === 0) return null
  return known.reduce((sum, value) => sum + value, 0)
}

function statusOf(
  records: RequestFields[],
  isKnown: (record: RequestFields) => boolean,
): 'known' | 'partial' | 'unknown' {
  const knownCount = records.filter(isKnown).length
  if (knownCount === records.length) return 'known'
  return knownCount === 0 ? 'unknown' : 'partial'
}

function refusedResponse(): Response {
  return Response.json(
    {
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message: REFUSED_REQUEST_MESSAGE,
      },
    },
    {
      status: REFUSED_REQUEST_STATUS,
      headers: { 'x-should-retry': 'false' },
    },
  )
}

function isAbort(error: unknown, signal: AbortSignal | null | undefined) {
  if (signal?.aborted) return true
  return error instanceof Error && error.name === 'AbortError'
}

function readTimeoutMs(headers: Headers): number {
  const requestSeconds = Number(headers.get(CLIENT_TIMEOUT_HEADER))
  if (requestSeconds > 0) return requestSeconds * 1000
  return Number(process.env.API_TIMEOUT_MS) || CLIENT_TIMEOUT_MS
}

function classifySendFailure(
  error: unknown,
  signal: AbortSignal | null | undefined,
  elapsedMs: number,
  timeoutMs: number,
): RequestErrorKind {
  if (!isAbort(error, signal)) return 'connection_failed'
  const ranOutOfTime = elapsedMs >= timeoutMs
  const isTimeoutSignal =
    signal?.reason instanceof Error && signal.reason.name === 'TimeoutError'
  return ranOutOfTime || isTimeoutSignal ? 'timeout' : 'aborted'
}

function neverRan(failure: RequestErrorKind | null, hasAnswer: boolean) {
  if (hasAnswer || failure === null) return false
  return failure !== 'aborted' && failure !== 'timeout'
}

export function createRequestLedger(options: {
  limitTokens: number | null
  jobHeaders: Record<string, string>
  loadPriceLookup: () => Promise<PriceLookup>
  onRequest: (record: RequestFields) => void
  onLimitReached: () => void
}): RequestLedger {
  const records: RequestFields[] = []
  const openRequests = new Map<OpenRequest, Promise<void>>()
  const { limitTokens } = options
  let usedTokens = 0
  let reservedTokens = 0
  let limitReached = false
  let isClosed = false
  let mainAnswer: MainAnswer | null = null

  function reserve(request: ModelRequest): Reservation | null {
    if (limitTokens === null) return { inputTokens: 0, total: 0, body: null }
    const inputTokens = Math.ceil(estimateTokens(request.body))
    const outputLeft = limitTokens - usedTokens - reservedTokens - inputTokens
    if (outputLeft < MIN_OUTPUT_TOKENS) return null
    const wantedOutput = request.outputCap ?? DEFAULT_OUTPUT_RESERVE
    const mustLower = wantedOutput > outputLeft
    if (mustLower && request.isSigned) return null
    const total = inputTokens + Math.min(wantedOutput, outputLeft)
    reservedTokens += total
    return {
      inputTokens,
      total,
      body: mustLower ? lowerOutputCap(request, outputLeft) : null,
    }
  }

  function chargeLimit(
    facts: AnswerFacts,
    reservation: Reservation,
    ranOnServer: boolean,
  ): void {
    if (limitTokens === null) return
    reservedTokens -= reservation.total
    const promptTokens =
      facts.inputTokens ?? (ranOnServer ? reservation.inputTokens : 0)
    const answerTokens = facts.outputTokens ?? estimateAnswerTokens(facts)
    usedTokens +=
      promptTokens +
      answerTokens +
      (facts.cacheReadTokens ?? 0) +
      (facts.cacheWriteTokens ?? 0)
  }

  function openRequest(
    request: ModelRequest,
    origin: RequestOrigin,
    reservation: Reservation,
    priceOf: PriceLookup,
  ): OpenRequest {
    const startedAt = performance.now()
    let markSettled = () => {}
    const settled = new Promise<void>(resolve => {
      markSettled = resolve
    })
    const entry: OpenRequest = {
      reader: null,
      settle(failure) {
        if (!openRequests.delete(entry)) return
        const facts = entry.reader?.facts ?? emptyAnswerFacts()
        const errorKind = facts.isLastPart
          ? facts.errorKind
          : (facts.errorKind ?? failure)
        if (!facts.isFinished) facts.outputTokens = null
        chargeLimit(
          facts,
          reservation,
          !neverRan(failure, entry.reader !== null),
        )
        const costMicros = priceOf(request.model, facts)
        const record: RequestFields = {
          request_id: randomUUID(),
          purpose: origin.purpose,
          agent: origin.agent,
          model_asked: request.model,
          model_answered: facts.model,
          model_differs:
            facts.model === null ? null : facts.model !== request.model,
          ok: errorKind === null,
          error_kind: errorKind,
          input_tokens: facts.inputTokens,
          output_tokens: facts.outputTokens,
          cache_read_tokens: facts.cacheReadTokens,
          cache_write_tokens: facts.cacheWriteTokens,
          cost_micros: costMicros,
          cost_status: costMicros === null ? 'unknown' : 'known',
          duration_ms: Math.round(performance.now() - startedAt),
        }
        records.push(record)
        if (origin.purpose === 'main') {
          mainAnswer = {
            ok: record.ok,
            errorKind,
            isRefused: facts.isRefused,
          }
        }
        options.onRequest(record)
        markSettled()
      },
    }
    openRequests.set(entry, settled)
    return entry
  }

  function watchAnswer(
    response: Response,
    entry: OpenRequest,
    format: ModelRequest['format'],
    signal: AbortSignal | null | undefined,
  ): Response {
    const reader = createAnswerReader(
      format,
      response.headers.get('content-type'),
    )
    entry.reader = reader
    const settleAtEnd = () => {
      reader.end()
      entry.settle(reader.facts.isFinished ? null : 'cut_off')
    }
    if (!response.body) {
      settleAtEnd()
      return response
    }
    const settleAborted = () => entry.settle('aborted')
    signal?.addEventListener('abort', settleAborted, { once: true })
    void openRequests.get(entry)?.then(() => {
      signal?.removeEventListener('abort', settleAborted)
    })
    const source = response.body.getReader()
    const watched = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await source.read()
          if (done) {
            settleAtEnd()
            controller.close()
            return
          }
          reader.push(value)
          if (reader.facts.isLastPart) entry.settle(null)
          controller.enqueue(value)
        } catch (error) {
          entry.settle(isAbort(error, signal) ? 'aborted' : 'cut_off')
          controller.error(error)
        }
      },
      cancel(reason) {
        entry.settle(reader.facts.isFinished ? null : 'aborted')
        return source.cancel(reason)
      },
    })
    return new Response(watched, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }

  async function sendModelRequest(
    base: typeof fetch,
    url: string,
    init: RequestInit,
    request: ModelRequest,
  ): Promise<Response> {
    const headers = new Headers(init.headers)
    const origin = readRequestOrigin(headers)
    if (!request.isSigned) removeSourceHeaders(headers)
    for (const [name, value] of Object.entries(options.jobHeaders)) {
      headers.set(name, value)
    }
    const priceOf = await options.loadPriceLookup()
    if (isClosed) return refusedResponse()
    const reservation = reserve(request)
    if (!reservation) {
      isClosed = true
      limitReached = true
      options.onLimitReached()
      return refusedResponse()
    }
    if (reservation.body) headers.delete('content-length')
    const body = reservation.body ?? init.body
    const entry = openRequest(request, origin, reservation, priceOf)
    const sentAt = performance.now()
    let response: Response
    try {
      response = await base(url, { ...init, headers, body })
    } catch (error) {
      entry.settle(
        classifySendFailure(
          error,
          init.signal,
          performance.now() - sentAt,
          readTimeoutMs(headers),
        ),
      )
      throw error
    }
    if (response.ok) {
      return watchAnswer(response, entry, request.format, init.signal)
    }
    const errorText = await response.text().catch(() => '')
    entry.settle(classifyHttpError(response.status, errorText))
    return new Response(errorText, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }

  return {
    wrapFetch(base) {
      const watchedFetch = (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ): Promise<Response> => {
        const url = input instanceof Request ? input.url : String(input)
        const request = readModelRequest(url, init?.body)
        if (!request || !init) return base(input, init)
        return sendModelRequest(base, url, init, request)
      }
      return Object.assign(watchedFetch, { preconnect: base.preconnect })
    },
    refuseNewRequests() {
      isClosed = true
    },
    settleOpenRequests() {
      for (const entry of [...openRequests.keys()]) entry.settle('aborted')
    },
    async waitForOpenRequests(timeoutMs) {
      const allSettled = async () => {
        while (openRequests.size > 0) await Promise.all(openRequests.values())
      }
      if (timeoutMs === undefined) return allSettled()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<void>(resolve => {
        timer = setTimeout(resolve, timeoutMs)
      })
      await Promise.race([allSettled(), timeout])
      clearTimeout(timer)
    },
    totals() {
      const costMicros = sumKnown(records, 'cost_micros')
      return {
        requests: records.length,
        input_tokens: sumKnown(records, 'input_tokens'),
        output_tokens: sumKnown(records, 'output_tokens'),
        cache_read_tokens: sumKnown(records, 'cache_read_tokens'),
        cache_write_tokens: sumKnown(records, 'cache_write_tokens'),
        tokens_status: statusOf(
          records,
          record =>
            record.input_tokens !== null && record.output_tokens !== null,
        ),
        cost_micros: costMicros,
        cost_status: statusOf(records, record => record.cost_micros !== null),
        limit_overrun_tokens:
          limitTokens === null ? 0 : Math.max(0, usedTokens - limitTokens),
      }
    },
    lastMainAnswer: () => mainAnswer,
    isLimitReached: () => limitReached,
  }
}
