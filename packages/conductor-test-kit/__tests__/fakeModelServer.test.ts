import { afterEach, describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const KIT_DIR = join(import.meta.dir, '..')
const SERVER = join(KIT_DIR, 'bin', 'fake-model-server.mjs')
const TOOLS = [{ type: 'function', function: { name: 'Bash' } }]
const USER_MESSAGE = { role: 'user', content: 'do the work' }

type Address = { base_url: string; report_url: string; model: string }

const running: ReturnType<typeof startProcess>[] = []

function startProcess(scenario: string) {
  return Bun.spawn(['node', SERVER, '--scenario', scenario], {
    stdout: 'pipe',
    stderr: 'inherit',
  })
}

afterEach(async () => {
  for (const server of running.splice(0)) {
    server.kill()
    await server.exited
  }
})

async function startServer(scenario: string): Promise<Address> {
  const server = startProcess(scenario)
  running.push(server)
  const { value } = await server.stdout.getReader().read()
  return JSON.parse(new TextDecoder().decode(value))
}

function chat(
  address: Address,
  messages: unknown[] = [USER_MESSAGE],
  options: Record<string, unknown> = {},
): Promise<Response> {
  return fetch(`${address.base_url}/chat/completions`, {
    method: 'POST',
    body: JSON.stringify({ model: 'asked-model', messages, ...options }),
  })
}

async function readReport(address: Address) {
  const response = await fetch(address.report_url)
  return (await response.json()) as any
}

function readStream(text: string): any[] {
  return text
    .split('\n\n')
    .filter(line => line.startsWith('data: {'))
    .map(line => JSON.parse(line.slice('data: '.length)))
}

describe('fake model server', () => {
  test('answers a tool call run, streaming and whole, and counts tokens', async () => {
    const address = await startServer('success_tools')
    const models = (await (
      await fetch(`${address.base_url}/models`)
    ).json()) as any
    expect(models.data[0].id).toBe(address.model)

    const first = await chat(address, [USER_MESSAGE], {
      stream: true,
      tools: TOOLS,
    })
    const chunks = readStream(await first.text())
    const call = chunks
      .flatMap(chunk => chunk.choices)
      .find(choice => choice.delta.tool_calls).delta.tool_calls[0]
    expect(call.function.name).toBe('Bash')
    expect(chunks.at(-1).usage.total_tokens).toBe(1240)

    const toolResult = { role: 'tool', tool_call_id: call.id, content: 'kit' }
    const second = await chat(address, [USER_MESSAGE, toolResult], {
      tools: TOOLS,
    })
    const completion = (await second.json()) as any
    expect(completion.choices[0].finish_reason).toBe('stop')

    const report = await readReport(address)
    expect(report.requests).toBe(2)
    expect(report.tokens).toEqual({
      input: 1300,
      output: 60,
      cache_read: 1200,
      total: 2560,
    })
    expect(report.tokens_reported_to_client).toEqual(report.tokens)
  })

  test('tells the helper request apart from the main request', async () => {
    const address = await startServer('success_helper')
    const mainAnswer = (await (
      await chat(address, [USER_MESSAGE], { tools: TOOLS })
    ).json()) as any
    const call = mainAnswer.choices[0].message.tool_calls[0].function
    const helperMessage = {
      role: 'user',
      content: JSON.parse(call.arguments).prompt,
    }
    const helperAnswer = (await (
      await chat(address, [helperMessage], { tools: TOOLS })
    ).json()) as any
    expect(call.name).toBe('Agent')
    expect(helperAnswer.choices[0].message.content).toContain('Helper report')
  })

  test('a request the scenario does not know gets a plain answer and is marked', async () => {
    const address = await startServer('success_tools')
    const answer = (await (await chat(address)).json()) as any
    expect(answer.choices[0].message.content).toBe('ok')
    expect((await readReport(address)).log[0].matched).toBe(false)
  })

  test('refuses with content_filter', async () => {
    const answer = (await (
      await chat(await startServer('refusal'))
    ).json()) as any
    expect(answer.choices[0].finish_reason).toBe('content_filter')
  })

  test('refuses connections when it is down, and the report still works', async () => {
    const address = await startServer('server_down')
    expect(chat(address)).rejects.toThrow()
    expect((await readReport(address)).requests).toBe(0)
  })

  test('is overloaded with 429 and then 503, without tokens', async () => {
    const address = await startServer('overloaded')
    const statuses: number[] = []
    for (let count = 0; count < 3; count += 1)
      statuses.push((await chat(address)).status)
    expect(statuses).toEqual([429, 503, 503])
    expect((await readReport(address)).tokens.total).toBe(0)
  })

  test('recovers after two failures', async () => {
    const address = await startServer('overloaded_recovers')
    await chat(address)
    await chat(address)
    expect((await chat(address)).status).toBe(200)
  })

  test('waits before the first byte when it is slow', async () => {
    const address = await startServer('slow_server')
    const signal = AbortSignal.timeout(500)
    const request = fetch(`${address.base_url}/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({ messages: [USER_MESSAGE] }),
      signal,
    })
    expect(request).rejects.toThrow()
    await request.catch(() => null)
    expect((await readReport(address)).requests).toBe(1)
  })

  test.each([
    true,
    false,
  ])('cuts the answer off in the middle, stream %p', async stream => {
    const address = await startServer('cut_off')
    const read = chat(address, [USER_MESSAGE], { stream }).then(response =>
      response.text(),
    )
    const text = await read.catch(() => '')
    expect(text).not.toContain('[DONE]')
    expect(text).not.toContain('"usage"')
    const report = await readReport(address)
    expect(report.tokens.total).toBe(15)
    expect(report.tokens_reported_to_client.total).toBe(0)
  })

  test.each([
    true,
    false,
  ])('sends broken JSON with status 200, stream %p', async stream => {
    const response = await chat(
      await startServer('broken_json'),
      [USER_MESSAGE],
      { stream },
    )
    expect(response.status).toBe(200)
    const text = (await response.text()).split('\n')[0]!
    expect(() => JSON.parse(text.replace('data: ', ''))).toThrow()
  })

  test('names another model', async () => {
    const address = await startServer('wrong_model_name')
    const answer = (await (await chat(address)).json()) as any
    expect(answer.model).toBe('another-model')
    expect((await readReport(address)).log[0]).toMatchObject({
      model_asked: 'asked-model',
      model_answered: 'another-model',
    })
  })

  test('leaves out token counts but still counts them itself', async () => {
    const address = await startServer('missing_usage')
    const answer = (await (await chat(address)).json()) as any
    expect(answer.usage).toBeUndefined()
    const report = await readReport(address)
    expect(report.tokens.total).toBe(15)
    expect(report.tokens_reported_to_client.total).toBe(0)
  })

  test('repeats the same tool call without end', async () => {
    const address = await startServer('endless_tool_call')
    const calls: string[] = []
    for (let count = 0; count < 4; count += 1) {
      const answer = (await (
        await chat(address, [USER_MESSAGE], { tools: TOOLS })
      ).json()) as any
      calls.push(answer.choices[0].message.tool_calls[0].function.arguments)
    }
    expect(new Set(calls).size).toBe(1)
  })

  test('every scenario file loads', () => {
    const files = readdirSync(join(KIT_DIR, 'scenarios'))
    const listed = Bun.spawnSync(['node', SERVER, '--list']).stdout.toString()
    expect(listed.trimEnd().split('\n')).toHaveLength(files.length)
  })

  test('stops with a clear message for an unknown scenario', () => {
    const result = Bun.spawnSync(['node', SERVER, '--scenario', 'absent'])
    expect(result.exitCode).toBe(2)
    expect(result.stderr.toString()).toContain('fake-model-server:')
  })
})
