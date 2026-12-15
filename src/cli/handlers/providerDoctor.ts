export type Tier = 'offline' | 'catalog' | 'full'
export type Step = { name: string; ok: boolean; info: string; hint?: string }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export type DoctorInput = {
  baseUrl?: string
  apiKey?: string
  model?: string
  tier: Tier
  fetch?: Fetch
  timeoutMs?: number
}

const TOOL = {
  type: 'function',
  function: {
    name: 'record_answer',
    description: 'Record the answer',
    parameters: {
      type: 'object',
      properties: { answer: { type: 'string' } },
      required: ['answer'],
    },
  },
}

function headers(apiKey?: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  }
}

async function call(
  input: DoctorInput,
  path: string,
  body?: unknown,
): Promise<Response> {
  const doFetch = input.fetch ?? fetch
  return doFetch(`${input.baseUrl!.replace(/\/+$/, '')}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: headers(input.apiKey),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(input.timeoutMs ?? 60_000),
  })
}

function failHint(status: number): string {
  if (status === 401 || status === 403)
    return 'The key was refused. Check it with /provider add <name> <url> <model> key=<key>.'
  if (status === 404)
    return 'The address answered 404. OpenAI-compatible servers usually end in /v1.'
  if (status === 429)
    return 'The server is limiting requests or the account is out of credit.'
  return 'Look at the server logs for this request.'
}

async function bad(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  return `HTTP ${res.status} ${text.slice(0, 200)}`.trim()
}

export async function runProviderDoctor(input: DoctorInput): Promise<Step[]> {
  const steps: Step[] = []
  const add = (step: Step) => {
    steps.push(step)
    return step.ok
  }
  let url: URL | undefined
  try {
    url = input.baseUrl ? new URL(input.baseUrl) : undefined
  } catch {}
  if (
    !add({
      name: 'config',
      ok: Boolean(url && /^https?:$/.test(url.protocol)),
      info: input.baseUrl
        ? `${input.baseUrl}, model ${input.model ?? 'not set'}`
        : 'no address',
      hint: 'Save the server with /provider add <name> <url> [model] [key=...], or pass --url.',
    })
  )
    return steps
  if (input.tier === 'offline') return steps

  let model = input.model
  try {
    const res = await call(input, '/models')
    if (!res.ok) {
      add({
        name: 'catalog',
        ok: false,
        info: await bad(res),
        hint: failHint(res.status),
      })
      return steps
    }
    const json = (await res.json()) as { data?: { id?: string }[] }
    const ids = (json.data ?? []).map(m => String(m.id))
    model ??= ids[0]
    const listed = !input.model || ids.includes(input.model)
    if (
      !add({
        name: 'catalog',
        ok: Boolean(model) && listed,
        info: `${ids.length} models${model ? `, using ${model}` : ''}`,
        hint: listed
          ? 'The server lists no models. Pass --model.'
          : `${input.model} is not in the list: ${ids.slice(0, 8).join(', ')}`,
      })
    )
      return steps
  } catch (error) {
    add({
      name: 'catalog',
      ok: false,
      info: String(error),
      hint: 'The server did not answer. Check the address and that it is running.',
    })
    return steps
  }
  if (input.tier !== 'full') return steps

  const chat = (extra: Record<string, unknown>) =>
    call(input, '/chat/completions', {
      model,
      max_tokens: 64,
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      ...extra,
    })

  try {
    const res = await chat({})
    if (!res.ok) {
      add({
        name: 'chat',
        ok: false,
        info: await bad(res),
        hint: failHint(res.status),
      })
      return steps
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[]
    }
    const text = json.choices?.[0]?.message?.content ?? ''
    if (
      !add({
        name: 'chat',
        ok: Boolean(text.trim()),
        info: `replied ${JSON.stringify(text.slice(0, 40))}`,
        hint: 'The reply was empty. The model may need a chat template.',
      })
    )
      return steps

    const streamed = await chat({ stream: true })
    const body = streamed.ok ? await streamed.text() : await bad(streamed)
    if (
      !add({
        name: 'streaming',
        ok: streamed.ok && /^data:/m.test(body),
        info: streamed.ok
          ? `${body.split('\n').filter(l => l.startsWith('data:')).length} events`
          : body,
        hint: 'ccz streams every reply. The server must send server-sent events (data: lines).',
      })
    )
      return steps

    const tooled = await call(input, '/chat/completions', {
      model,
      max_tokens: 128,
      messages: [
        { role: 'user', content: 'Call record_answer with answer "ok".' },
      ],
      tools: [TOOL],
      tool_choice: 'auto',
    })
    if (!tooled.ok) {
      add({
        name: 'tools',
        ok: false,
        info: await bad(tooled),
        hint: 'Start the server with tool calling on (vLLM: --enable-auto-tool-choice --tool-call-parser <parser>).',
      })
      return steps
    }
    const tj = (await tooled.json()) as {
      choices?: {
        message?: { tool_calls?: { function?: { name?: string } }[] }
      }[]
    }
    const called = tj.choices?.[0]?.message?.tool_calls?.[0]?.function?.name
    add({
      name: 'tools',
      ok: called === 'record_answer',
      info: called ? `called ${called}` : 'no tool call',
      hint: 'The model did not call the tool. ccz needs tool calls to edit files. Try another model or tool-call parser.',
    })
  } catch (error) {
    add({
      name: 'chat',
      ok: false,
      info: String(error),
      hint: 'The request failed or timed out.',
    })
  }
  return steps
}

export function formatSteps(steps: Step[]): string {
  const lines = steps.map(
    s => `${s.ok ? 'PASS' : 'FAIL'}  ${s.name.padEnd(10)} ${s.info}`,
  )
  const failed = steps.find(s => !s.ok)
  if (failed?.hint) lines.push('', `Next: ${failed.hint}`)
  return lines.join('\n')
}
