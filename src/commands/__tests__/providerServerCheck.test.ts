import { afterEach, describe, expect, test } from 'bun:test'
import { readServerOptions } from '../provider.js'
import {
  checkSavedServer,
  type ServerCheckFetch,
} from '../providerServerCheck.js'

const SECRET = 'sk-test-secret-value'
const server = { baseUrl: 'http://127.0.0.1:9/v1', apiKey: SECRET }

function modelList(ids: string[]): ServerCheckFetch {
  return async () => Response.json({ data: ids.map(id => ({ id })) })
}

describe('checkSavedServer', () => {
  test('reports a reachable server and how many models it lists', async () => {
    const seen: { url: string; authorization?: string }[] = []
    const fetchImpl: ServerCheckFetch = async (url, init) => {
      const headers = init?.headers as Record<string, string>
      seen.push({ url, authorization: headers.authorization })
      return Response.json({ data: [{ id: 'qwen4' }, { id: 'muse' }] })
    }

    const text = await checkSavedServer(
      { ...server, model: 'qwen4' },
      fetchImpl,
    )

    expect(text).toContain('Reachable')
    expect(text).toContain('2 models')
    expect(text).not.toContain(SECRET)
    expect(seen).toEqual([
      {
        url: 'http://127.0.0.1:9/v1/models',
        authorization: `Bearer ${SECRET}`,
      },
    ])
  })

  test('names the listed models when the chosen model is missing', async () => {
    const text = await checkSavedServer(
      { ...server, model: 'gpt-x' },
      modelList(['qwen4', 'muse']),
    )
    expect(text).toStartWith('Reachable, but gpt-x is not in the list')
    expect(text).toContain('qwen4, muse')
  })

  test('reports a refused key without printing it', async () => {
    const text = await checkSavedServer(
      server,
      async () => new Response('bad key', { status: 401 }),
    )
    expect(text).toStartWith(
      'Not reachable: the server refused the key (HTTP 401)',
    )
    expect(text).not.toContain(SECRET)
  })

  test('reports connection refused', async () => {
    const text = await checkSavedServer(server, async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:9')
    })
    expect(text).toStartWith('Not reachable: connection refused')
  })

  test('reports a timeout', async () => {
    const text = await checkSavedServer(server, async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    expect(text).toContain('timeout')
  })

  test('passes a time limit to the request', async () => {
    let signal: AbortSignal | null | undefined
    await checkSavedServer(server, async (_url, init) => {
      signal = init?.signal
      return Response.json({ data: [] })
    })
    expect(signal).toBeInstanceOf(AbortSignal)
  })
})

describe('key=env:VARIABLE', () => {
  const VARIABLE = 'CCZ_TEST_PROVIDER_KEY'
  afterEach(() => {
    delete process.env[VARIABLE]
  })

  test('reads the key from the environment variable', () => {
    process.env[VARIABLE] = SECRET
    expect(readServerOptions([`key=env:${VARIABLE}`])).toEqual({
      apiKey: SECRET,
    })
  })

  test('fails clearly when the variable is not set', () => {
    expect(readServerOptions([`key=env:${VARIABLE}`])).toBe(
      `Environment variable ${VARIABLE} is not set.`,
    )
  })
})
