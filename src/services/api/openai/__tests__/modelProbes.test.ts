import { describe, expect, test } from 'bun:test'
import {
  type ProbeResponse,
  runModelProbes,
  type SendProbe,
  toObserved,
} from '../modelProbes.js'

type Body = Record<string, unknown>
type Reply = ProbeResponse | Error | 'hang'

const ok = (message: Record<string, unknown>): ProbeResponse => ({
  status: 200,
  body: { choices: [{ message }] },
})
const TOOL_CALL = ok({
  content: null,
  tool_calls: [
    { function: { name: 'record_word', arguments: '{"word":"ready"}' } },
  ],
})
const TEXT = ok({ content: 'ready' })

function kindOf(body: Body): string {
  if (body.tool_choice) return 'forced'
  if (body.tools) return 'tool'
  if (body.response_format) return 'json'
  if (body.reasoning_effort) return 'effort'
  return 'plain'
}

function fakeServer(replies: Record<string, Reply>): SendProbe {
  return body => {
    const reply = replies[kindOf(body)] ?? TEXT
    if (reply === 'hang') return new Promise(() => {})
    if (reply instanceof Error) return Promise.reject(reply)
    return Promise.resolve(reply)
  }
}

const able = {
  plain: TEXT,
  tool: TOOL_CALL,
  forced: TOOL_CALL,
  json: ok({ content: '{"word":"ready"}' }),
  effort: ok({ content: 'ready', reasoning_content: 'thinking about it' }),
}

async function findings(replies: Record<string, Reply>) {
  const results = await runModelProbes({
    model: 'muse',
    send: fakeServer(replies),
    timeLimitMs: 20,
  })
  return Object.fromEntries(
    Object.entries(results.findings).map(([name, finding]) => [
      name,
      finding.answer,
    ]),
  )
}

describe('runModelProbes', () => {
  test('a capable model answers yes to every probe', async () => {
    expect(await findings(able)).toEqual({
      nativeToolCall: 'yes',
      forcedToolChoice: 'yes',
      jsonSchemaOutput: 'yes',
      reasoningEffort: 'yes',
      reasoningContent: 'yes',
    })
  })

  test('a model that only writes text answers no', async () => {
    expect(
      await findings({ json: ok({ content: 'the word is ready' }) }),
    ).toEqual({
      nativeToolCall: 'no',
      forcedToolChoice: 'no',
      jsonSchemaOutput: 'no',
      reasoningEffort: 'yes',
      reasoningContent: 'no',
    })
  })

  test('a refused parameter is a no', async () => {
    const refused = { status: 400, body: { error: 'unsupported' } }
    const answers = await findings({
      ...able,
      forced: refused,
      json: { status: 422, body: null },
      effort: refused,
    })
    expect(answers.forcedToolChoice).toBe('no')
    expect(answers.jsonSchemaOutput).toBe('no')
    expect(answers.reasoningEffort).toBe('no')
    expect(answers.nativeToolCall).toBe('yes')
  })

  test('an error, a server fault or a timeout is unknown, never no', async () => {
    const answers = await findings({
      ...able,
      tool: new Error('socket closed'),
      forced: { status: 503, body: null },
      json: 'hang',
      effort: { status: 200, body: { unexpected: true } },
    })
    expect(answers).toEqual({
      nativeToolCall: 'unknown',
      forcedToolChoice: 'unknown',
      jsonSchemaOutput: 'unknown',
      reasoningEffort: 'unknown',
      reasoningContent: 'no',
    })
  })

  test('when the plain request fails everything is unknown and nothing else is sent', async () => {
    let sent = 0
    const results = await runModelProbes({
      model: 'muse',
      timeLimitMs: 20,
      send: () => {
        sent++
        return Promise.resolve({
          status: 400,
          body: { error: 'no such model' },
        })
      },
    })
    expect(sent).toBe(1)
    expect(results.firstRequestSeconds).toBeNull()
    expect(
      Object.values(results.findings).every(
        finding => finding.answer === 'unknown',
      ),
    ).toBe(true)
  })

  test('inline think tags count as reasoning content', async () => {
    const answers = await findings({
      plain: ok({ content: '<think>hm</think>ready' }),
    })
    expect(answers.reasoningContent).toBe('yes')
  })

  test('times the first request and stamps every observation', async () => {
    const ticks = [1000, 1000, 3500]
    const results = await runModelProbes({
      model: 'muse',
      send: fakeServer(able),
      now: () => ticks.shift() ?? 3500,
    })
    expect(results.firstRequestSeconds).toBe(2.5)
    const observed = toObserved(results)
    expect(observed.firstRequestSeconds).toEqual({
      seconds: 2.5,
      probedAt: new Date(1000).toISOString(),
    })
    expect(observed.nativeToolCall).toEqual({
      answer: 'yes',
      probedAt: new Date(1000).toISOString(),
    })
  })

  test('sends the model name and never a stream', async () => {
    const bodies: Body[] = []
    await runModelProbes({
      model: 'muse',
      send: body => {
        bodies.push(body)
        return Promise.resolve(TEXT)
      },
    })
    expect(bodies).toHaveLength(5)
    expect(
      bodies.every(body => body.model === 'muse' && body.stream === false),
    ).toBe(true)
  })
})
