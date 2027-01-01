import { describe, expect, test } from 'bun:test'
import { runWithAgentContext } from '../../utils/agentContext.js'
import type { ConductorEventFields } from '../eventSchema.js'
import {
  createRequestLedger,
  REFUSED_REQUEST_MESSAGE,
} from '../requestLedger.js'
import { buildSourceHeaders, runAsSideRequest } from '../requestSource.js'

type SentRequest = {
  url: string
  headers: Headers
  body: Record<string, unknown>
}
type Answer = Response | Error | Promise<Response>

const CHAT_URL = 'http://model.test/v1/chat/completions'
const MESSAGES_URL = 'https://api.anthropic.com/v1/messages?beta=true'
const CHAT_USAGE = { prompt_tokens: 100, completion_tokens: 20 }

function sse(...parts: (object | string)[]): Response {
  const text = parts
    .map(part => (typeof part === 'string' ? part : JSON.stringify(part)))
    .map(part => `data: ${part}\n\n`)
    .join('')
  return new Response(text, {
    headers: { 'content-type': 'text/event-stream' },
  })
}

function chatAnswer(usage: object | null = CHAT_USAGE): Response {
  return Response.json({
    model: 'qwen4',
    choices: [{ finish_reason: 'stop', message: { content: 'hello' } }],
    ...(usage && { usage }),
  })
}

function setUp(answer: () => Answer, limitTokens: number | null = null) {
  const sent: SentRequest[] = []
  const records: ConductorEventFields<'request'>[] = []
  let limitCalls = 0
  const ledger = createRequestLedger({
    limitTokens,
    jobHeaders: { 'x-conductor-job-id': 'job-1' },
    loadPriceLookup: async () => () => null,
    onRequest: record => records.push(record),
    onLimitReached: () => {
      limitCalls += 1
    },
  })
  const base = async (url: unknown, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body ?? '{}')),
    })
    const result = await answer()
    if (result instanceof Error) throw result
    return result
  }
  const send = ledger.wrapFetch(base as unknown as typeof fetch)
  const post = (
    url: string,
    body: object,
    headers: Record<string, string> = {},
    signal?: AbortSignal,
  ) =>
    send(url, { method: 'POST', body: JSON.stringify(body), headers, signal })
  return { ledger, sent, records, post, send, limitCalls: () => limitCalls }
}

const CHAT_BODY = {
  model: 'qwen4',
  messages: [{ role: 'user', content: 'hi' }],
}

describe('what a request event says', () => {
  test.each([
    [
      'an OpenAI-compatible stream',
      CHAT_URL,
      { ...CHAT_BODY, stream: true },
      () =>
        sse(
          { model: 'qwen4', choices: [{ delta: { content: 'hi' } }] },
          { model: 'qwen4', choices: [{ delta: {}, finish_reason: 'stop' }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 100,
              completion_tokens: 20,
              prompt_tokens_details: { cached_tokens: 30 },
            },
          },
          '[DONE]',
        ),
      [70, 20, 30, null],
    ],
    [
      'an OpenAI-compatible whole answer',
      CHAT_URL,
      CHAT_BODY,
      () => chatAnswer(),
      [100, 20, null, null],
    ],
    [
      'an Anthropic stream',
      MESSAGES_URL,
      { ...CHAT_BODY, stream: true },
      () =>
        sse(
          {
            type: 'message_start',
            message: {
              model: 'qwen4',
              usage: {
                input_tokens: 5,
                output_tokens: 1,
                cache_read_input_tokens: 40,
                cache_creation_input_tokens: 7,
              },
            },
          },
          {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn' },
            usage: { output_tokens: 20 },
          },
          { type: 'message_stop' },
        ),
      [5, 20, 40, 7],
    ],
    [
      'an Anthropic whole answer',
      MESSAGES_URL,
      CHAT_BODY,
      () =>
        Response.json({
          type: 'message',
          model: 'qwen4',
          stop_reason: 'end_turn',
          usage: { input_tokens: 5, output_tokens: 20 },
        }),
      [5, 20, null, null],
    ],
    [
      'a Gemini stream',
      'https://g.test/v1beta/models/qwen4:streamGenerateContent?alt=sse',
      { contents: [] },
      () =>
        sse({
          modelVersion: 'qwen4',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: {
            promptTokenCount: 100,
            cachedContentTokenCount: 30,
            candidatesTokenCount: 15,
            thoughtsTokenCount: 5,
          },
        }),
      [70, 20, 30, null],
    ],
    [
      'a Gemini whole answer',
      'https://g.test/v1beta/models/qwen4:generateContent',
      { contents: [] },
      () =>
        Response.json({
          modelVersion: 'qwen4',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
        }),
      [100, 20, null, null],
    ],
    [
      'an OpenAI Responses stream',
      'https://api.openai.com/v1/responses',
      { model: 'qwen4', input: [] },
      () =>
        sse(
          { type: 'response.created', response: { model: 'qwen4' } },
          {
            type: 'response.completed',
            response: {
              model: 'qwen4',
              usage: {
                input_tokens: 100,
                output_tokens: 20,
                input_tokens_details: { cached_tokens: 30 },
              },
            },
          },
        ),
      [70, 20, 30, null],
    ],
    [
      'a Bedrock event stream',
      'https://bedrock.test/model/qwen4/invoke-with-response-stream',
      { messages: [] },
      () => {
        const frame = (part: object) =>
          `\u0000:event{"bytes":"${Buffer.from(JSON.stringify(part)).toString('base64')}"}`
        return new Response(
          frame({
            type: 'message_start',
            message: { model: 'qwen4', usage: { input_tokens: 5 } },
          }) +
            frame({
              type: 'message_delta',
              delta: { stop_reason: 'end_turn' },
              usage: { output_tokens: 20 },
            }) +
            frame({ type: 'message_stop' }),
          { headers: { 'content-type': 'application/vnd.amazon.eventstream' } },
        )
      },
      [5, 20, null, null],
    ],
  ] as const)('%s', async (_name, url, body, answer, tokens) => {
    const { post, records } = setUp(answer)
    const original = await answer().text()
    expect(await (await post(url, body)).text()).toBe(original)
    expect(records).toHaveLength(1)
    const [input, output, cacheRead, cacheWrite] = tokens
    expect(records[0]).toMatchObject({
      model_asked: 'qwen4',
      model_answered: 'qwen4',
      model_differs: false,
      ok: true,
      error_kind: null,
      input_tokens: input,
      output_tokens: output,
      cache_read_tokens: cacheRead,
      cache_write_tokens: cacheWrite,
    })
  })

  test('missing usage is null while a reported zero stays zero', async () => {
    const answers = [
      chatAnswer(null),
      chatAnswer({ prompt_tokens: 0, completion_tokens: 0 }),
    ]
    const { post, records, ledger } = setUp(() => answers.shift()!)
    await (await post(CHAT_URL, CHAT_BODY)).text()
    await (await post(CHAT_URL, CHAT_BODY)).text()
    expect(records.map(record => record.input_tokens)).toEqual([null, 0])
    expect(records.map(record => record.output_tokens)).toEqual([null, 0])
    expect(ledger.totals()).toMatchObject({
      requests: 2,
      input_tokens: 0,
      tokens_status: 'partial',
      cost_micros: null,
      cost_status: 'unknown',
    })
  })

  test('a stream cut in the middle keeps the prompt count and loses the answer count', async () => {
    const { post, records } = setUp(() =>
      sse({
        type: 'message_start',
        message: { model: 'm', usage: { input_tokens: 5, output_tokens: 1 } },
      }),
    )
    await (await post(MESSAGES_URL, CHAT_BODY)).text()
    expect(records[0]).toMatchObject({
      ok: false,
      error_kind: 'cut_off',
      input_tokens: 5,
      output_tokens: null,
      model_answered: 'm',
      model_differs: true,
    })
  })

  test.each([
    [500, 'boom', 'bad_response'],
    [503, 'busy', 'overloaded'],
    [429, 'slow down', 'rate_limited'],
    [404, 'nothing here', 'model_not_found'],
    [400, 'Invalid model name passed in model=x', 'model_not_found'],
    [400, 'maximum context length is 8192 tokens', 'prompt_too_long'],
    [401, 'who are you', 'auth'],
    [400, 'bad field', 'other'],
  ])('status %i (%s) is %s and passes through unchanged', async (status, text, kind) => {
    const { post, records } = setUp(() => new Response(text, { status }))
    const response = await post(CHAT_URL, CHAT_BODY)
    expect(response.status).toBe(status)
    expect(await response.text()).toBe(text)
    expect(records[0]).toMatchObject({
      ok: false,
      error_kind: kind,
      input_tokens: null,
      model_answered: null,
      model_differs: null,
    })
  })

  test('an unreachable server and an abort are told apart', async () => {
    const down = setUp(() => new TypeError('fetch failed'))
    await expect(down.post(CHAT_URL, CHAT_BODY)).rejects.toThrow('fetch failed')
    expect(down.records[0]!.error_kind).toBe('connection_failed')

    const abortError = new DOMException('Aborted', 'AbortError')
    const stopped = setUp(() => abortError)
    await expect(stopped.post(CHAT_URL, CHAT_BODY)).rejects.toThrow('Aborted')
    expect(stopped.records[0]!.error_kind).toBe('aborted')

    const late = setUp(() =>
      Bun.sleep(1_010).then(() => {
        throw abortError
      }),
    )
    const headers = { 'x-stainless-timeout': '1' }
    await expect(late.post(CHAT_URL, CHAT_BODY, headers)).rejects.toThrow()
    expect(late.records[0]!.error_kind).toBe('timeout')
  })

  test('an answer that is not JSON is a bad response', async () => {
    const { post, records } = setUp(() => sse('{"id":"x","choices":[{'))
    await (await post(CHAT_URL, CHAT_BODY)).text()
    expect(records[0]).toMatchObject({ ok: false, error_kind: 'bad_response' })
  })

  test('an error sent inside a stream is an error', async () => {
    const { post, records } = setUp(() =>
      sse({ type: 'error', error: { type: 'overloaded_error' } }),
    )
    await (await post(MESSAGES_URL, CHAT_BODY)).text()
    expect(records[0]!.error_kind).toBe('overloaded')
  })

  test('other traffic is not touched', async () => {
    const { post, send, records, sent } = setUp(() => Response.json({}))
    await post('https://mcp.test/messages', { jsonrpc: '2.0', method: 'x' })
    await post('https://api.anthropic.com/v1/messages/count_tokens', CHAT_BODY)
    await send('http://model.test/v1/models')
    expect(records).toEqual([])
    expect(sent).toHaveLength(3)
    expect(sent[0]!.headers.has('x-conductor-job-id')).toBe(false)
  })
})

describe('who asked', () => {
  test('tags set the purpose and agent and never leave the process', async () => {
    const { post, records, sent } = setUp(() => chatAnswer())
    const ask = async (source: string, agentId?: string) =>
      (
        await post(CHAT_URL, CHAT_BODY, buildSourceHeaders(source, agentId))
      ).text()
    await ask('sdk')
    await ask('agent:builtin:Explore', 'a1')
    await ask('compact', 'fork-1')
    await ask('extract_memories', 'fork-2')
    await runAsSideRequest('auto_mode', async () =>
      (await post(CHAT_URL, CHAT_BODY)).text(),
    )
    await runWithAgentContext({ agentId: 'a2', agentType: 'subagent' }, () =>
      ask('compact', 'fork-3'),
    )
    expect(records.map(({ purpose, agent }) => [purpose, agent])).toEqual([
      ['main', null],
      ['helper', 'a1'],
      ['summary', null],
      ['other', null],
      ['safety', null],
      ['summary', 'a2'],
    ])
    for (const request of sent) {
      expect([...request.headers.keys()].join()).not.toContain('x-ccz-')
      expect(request.headers.get('x-conductor-job-id')).toBe('job-1')
    }
  })
})

describe('requests signed over their headers and body', () => {
  const signedUrl = 'https://bedrock.test/model/qwen4/invoke'
  const body = { messages: [], max_tokens: 4_000 }

  test('keep every header that was signed', async () => {
    const { post, sent, records } = setUp(() => chatAnswer())
    await post(signedUrl, body, buildSourceHeaders('compact', undefined))
    expect(sent[0]!.headers.get('x-ccz-request-source')).toBe('compact')
    expect(records).toEqual([])
  })

  test('are not sent when the output cap would have to change', async () => {
    const { post, sent } = setUp(() => chatAnswer(), 3_000)
    expect((await post(signedUrl, body)).status).toBe(400)
    expect(sent).toEqual([])
  })
})

describe('max_total_tokens', () => {
  const cappedBody = { ...CHAT_BODY, max_tokens: 4_000 }

  test('a body is sent unchanged while enough is left', async () => {
    const { post, sent } = setUp(() => chatAnswer(), 100_000)
    await (await post(CHAT_URL, cappedBody)).text()
    expect(sent[0]!.body).toEqual(cappedBody)
  })

  test('the output cap is lowered to what is left', async () => {
    const { post, sent } = setUp(() => chatAnswer(), 3_000)
    await (await post(CHAT_URL, cappedBody)).text()
    const cap = sent[0]!.body.max_tokens as number
    expect(cap).toBeLessThan(3_000)
    expect(cap).toBeGreaterThanOrEqual(1_000)
  })

  test('the thinking budget follows a lowered Anthropic cap', async () => {
    const { post, sent } = setUp(() => chatAnswer(), 3_000)
    await post(MESSAGES_URL, {
      ...cappedBody,
      thinking: { type: 'enabled', budget_tokens: 3_999 },
    })
    const { max_tokens, thinking } = sent[0]!.body as {
      max_tokens: number
      thinking: { budget_tokens: number }
    }
    expect(thinking.budget_tokens).toBeLessThan(max_tokens)
  })

  function gatedServer(limitTokens: number) {
    const releases: (() => void)[] = []
    const setup = setUp(
      () =>
        new Promise<Response>(resolve => {
          releases.push(() => resolve(chatAnswer()))
        }),
      limitTokens,
    )
    const answerNext = async () => {
      releases.shift()!()
      await Bun.sleep(5)
    }
    return { ...setup, answerNext }
  }

  const readText = (response: Response) => response.text()

  test('a request that does not fit beside open ones waits and is then sent', async () => {
    const { post, sent, answerNext, ledger, limitCalls } = gatedServer(9_000)
    const answers = [1, 2, 3].map(() =>
      post(CHAT_URL, cappedBody).then(readText),
    )
    await Bun.sleep(5)
    expect(sent).toHaveLength(2)
    await answerNext()
    expect(sent).toHaveLength(3)
    await answerNext()
    await answerNext()
    for (const text of await Promise.all(answers)) {
      expect(text).toContain('qwen4')
    }
    for (const { body } of sent) {
      expect(body.max_tokens).toBe(cappedBody.max_tokens)
    }
    expect(limitCalls()).toBe(0)
    expect(ledger.isLimitReached()).toBe(false)
  })

  test('waiting requests are served in the order they came', async () => {
    const { post, sent, answerNext } = gatedServer(10_000)
    const caps = { first: 4_000, large: 9_000, small: 1_000, smaller: 1_000 }
    const names = Object.keys(caps)
    const answers = Object.entries(caps).map(([name, cap]) =>
      post(CHAT_URL, {
        model: 'qwen4',
        max_tokens: cap,
        messages: [{ role: 'user', content: name }],
      }).then(readText),
    )
    const sentNames = () =>
      sent.map(
        ({ body }) => (body.messages as { content: string }[])[0]!.content,
      )
    await Bun.sleep(5)
    expect(sentNames()).toEqual(['first'])
    await answerNext()
    expect(sentNames()).toEqual(['first', 'large'])
    await answerNext()
    expect(sentNames()).toEqual(names)
    await answerNext()
    await answerNext()
    await Promise.all(answers)
  })

  test('the run is out of tokens only when nothing else is open', async () => {
    const { post, sent, answerNext, ledger, limitCalls } = gatedServer(5_000)
    const tooLong = {
      ...cappedBody,
      messages: [{ role: 'user', content: 'word '.repeat(4_000) }],
    }
    const first = post(CHAT_URL, cappedBody).then(readText)
    const refusals = [post(CHAT_URL, tooLong), post(CHAT_URL, cappedBody)]
    await Bun.sleep(5)
    expect(limitCalls()).toBe(0)
    await answerNext()
    await first
    for (const refused of await Promise.all(refusals)) {
      expect(refused.status).toBe(400)
      expect(await refused.text()).toContain(REFUSED_REQUEST_MESSAGE)
    }
    expect((await post(CHAT_URL, cappedBody)).status).toBe(400)
    expect(sent).toHaveLength(1)
    expect(limitCalls()).toBe(1)
    expect(ledger.isLimitReached()).toBe(true)
  })

  test('an abort ends the waiting at once and lets the next one through', async () => {
    const { post, sent, answerNext, records } = gatedServer(9_000)
    const stop = new AbortController()
    const first = post(CHAT_URL, cappedBody).then(readText)
    const large = { ...cappedBody, max_tokens: 8_500 }
    const aborted = post(CHAT_URL, large, {}, stop.signal)
    const last = post(CHAT_URL, cappedBody).then(readText)
    await Bun.sleep(5)
    expect(sent).toHaveLength(1)
    stop.abort()
    await expect(aborted).rejects.toThrow('aborted')
    await Bun.sleep(5)
    expect(sent).toHaveLength(2)
    await answerNext()
    await answerNext()
    await Promise.all([first, last])
    expect(records).toHaveLength(2)
  })

  test('the end of the run refuses the waiting requests', async () => {
    const { post, ledger, answerNext } = gatedServer(6_000)
    const first = post(CHAT_URL, cappedBody).then(readText)
    const waiting = post(CHAT_URL, cappedBody)
    await Bun.sleep(5)
    ledger.refuseNewRequests()
    expect((await waiting).status).toBe(400)
    expect(ledger.isLimitReached()).toBe(false)
    await answerNext()
    await first
  })

  test('the real count replaces the reservation and an overrun is reported', async () => {
    const { post, ledger } = setUp(
      () => chatAnswer({ prompt_tokens: 9_000, completion_tokens: 2_000 }),
      10_000,
    )
    await (await post(CHAT_URL, cappedBody)).text()
    expect(ledger.totals().limit_overrun_tokens).toBe(1_000)
    expect((await post(CHAT_URL, cappedBody)).status).toBe(400)
  })

  test('a failed request gives its reservation back', async () => {
    const { post } = setUp(() => new Response('x', { status: 500 }), 5_000)
    for (const _attempt of [1, 2, 3]) {
      expect((await post(CHAT_URL, cappedBody)).status).toBe(500)
    }
  })

  test('an answer without usage still counts towards the limit', async () => {
    const longPrompt = 'word '.repeat(3_000)
    const { post, ledger } = setUp(() => chatAnswer(null), 6_000)
    const body = {
      ...cappedBody,
      messages: [{ role: 'user', content: longPrompt }],
    }
    await (await post(CHAT_URL, body)).text()
    expect((await post(CHAT_URL, body)).status).toBe(400)
    expect(ledger.totals().input_tokens).toBeNull()
  })
})

describe('the end of the run', () => {
  test('open requests are counted as aborted', async () => {
    const setup = setUp(() => new Promise<Response>(() => {}))
    void setup.post(CHAT_URL, CHAT_BODY)
    await Bun.sleep(5)
    await setup.ledger.waitForOpenRequests(5)
    expect(setup.records).toEqual([])
    setup.ledger.settleOpenRequests()
    expect(setup.records[0]!.error_kind).toBe('aborted')
  })
})
