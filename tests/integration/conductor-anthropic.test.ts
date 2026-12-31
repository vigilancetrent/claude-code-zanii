import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseConductorJob } from '../../src/conductor/jobFile.ts'
import {
  resetConductorSessionForTests,
  startConductorSession,
} from '../../src/conductor/session.ts'
import { executeNonStreamingRequest } from '../../src/services/api/claude.ts'

const folder = mkdtempSync(join(tmpdir(), 'ccz-anthropic-'))
const previousEnv = { ...process.env }
;(globalThis as unknown as { MACRO: Record<string, string> }).MACRO ??= {
  VERSION: 'test',
}

afterEach(() => {
  resetConductorSessionForTests()
  for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY']) {
    if (previousEnv[name] === undefined) delete process.env[name]
    else process.env[name] = previousEnv[name]
  }
  rmSync(folder, { recursive: true, force: true })
})

describe('the Anthropic path in a Conductor job', () => {
  test('the whole-answer retry of a broken stream is a main request', async () => {
    const receivedHeaders: string[] = []
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        receivedHeaders.push(...request.headers.keys())
        return Response.json({
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1_000, output_tokens: 100 },
        })
      },
    })
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.port}`
    process.env.ANTHROPIC_API_KEY = 'test-placeholder-key'
    const lines: string[] = []
    const job = parseConductorJob(
      JSON.stringify({
        version: 2,
        job_id: 'q',
        attempt: 1,
        events_path: join(folder, 'events.jsonl'),
      }),
    )
    await startConductorSession(job, 'test', {
      writeLine: line => lines.push(line),
    })
    const params = {
      model: 'claude-sonnet-5',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'hi' }],
    }
    const request = executeNonStreamingRequest(
      { model: params.model, source: 'sdk' },
      {
        model: params.model,
        thinkingConfig: { type: 'disabled' },
        signal: new AbortController().signal,
      },
      () =>
        params as unknown as ReturnType<
          Parameters<typeof executeNonStreamingRequest>[2]
        >,
      () => {},
      () => {},
    )
    let step = await request.next()
    while (!step.done) step = await request.next()
    await server.stop(true)

    const events = lines.map(line => JSON.parse(line).event)
    expect(events.at(-1)).toMatchObject({
      type: 'request',
      purpose: 'main',
      model_answered: 'claude-sonnet-5',
      input_tokens: 1_000,
      output_tokens: 100,
      cost_micros: 3_000,
      cost_status: 'known',
    })
    expect(receivedHeaders.join()).not.toContain('x-ccz')
  })
})
