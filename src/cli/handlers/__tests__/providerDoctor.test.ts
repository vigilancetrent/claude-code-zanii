import { describe, expect, test } from 'bun:test'
import { formatSteps, runProviderDoctor } from '../providerDoctor.js'

function server(routes: Record<string, (body: any) => Response>) {
  const calls: string[] = []
  const fetch = async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const key = `${url.replace('http://h/v1', '')}${body?.stream ? ':stream' : body?.tools ? ':tools' : ''}`
    calls.push(key)
    return (routes[key] ?? (() => new Response('nope', { status: 404 })))(body)
  }
  return { fetch, calls }
}

const json = (v: unknown) => new Response(JSON.stringify(v))

describe('runProviderDoctor', () => {
  test('offline only checks the address', async () => {
    const steps = await runProviderDoctor({
      baseUrl: 'ftp://x',
      tier: 'offline',
    })
    expect(steps).toMatchObject([{ name: 'config', ok: false }])
  })

  test('full walks every step on a working server', async () => {
    const s = server({
      '/models': () => json({ data: [{ id: 'm1' }] }),
      '/chat/completions': () =>
        json({ choices: [{ message: { content: 'ok' } }] }),
      '/chat/completions:stream': () =>
        new Response('data: {}\n\ndata: [DONE]\n'),
      '/chat/completions:tools': () =>
        json({
          choices: [
            {
              message: {
                tool_calls: [{ function: { name: 'record_answer' } }],
              },
            },
          ],
        }),
    })
    const steps = await runProviderDoctor({
      baseUrl: 'http://h/v1/',
      tier: 'full',
      fetch: s.fetch,
    })
    expect(steps.map(x => [x.name, x.ok])).toEqual([
      ['config', true],
      ['catalog', true],
      ['chat', true],
      ['streaming', true],
      ['tools', true],
    ])
  })

  test('stops at the first failure with a hint', async () => {
    const s = server({
      '/models': () => new Response('bad key', { status: 401 }),
    })
    const steps = await runProviderDoctor({
      baseUrl: 'http://h/v1',
      tier: 'full',
      fetch: s.fetch,
    })
    expect(steps.at(-1)).toMatchObject({ name: 'catalog', ok: false })
    expect(s.calls).toEqual(['/models'])
    expect(formatSteps(steps)).toContain('Next: The key was refused')
  })

  test('a model missing from the list fails the catalog step', async () => {
    const s = server({ '/models': () => json({ data: [{ id: 'm1' }] }) })
    const steps = await runProviderDoctor({
      baseUrl: 'http://h/v1',
      model: 'm2',
      tier: 'catalog',
      fetch: s.fetch,
    })
    expect(steps.at(-1)).toMatchObject({ name: 'catalog', ok: false })
  })
})
