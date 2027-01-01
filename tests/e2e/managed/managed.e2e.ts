import { describe, expect, test } from 'bun:test'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { randomBytes } from 'crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { conductorLineSchema } from '../../../src/conductor/eventSchema.ts'
import { validateStream } from '../../../packages/conductor-test-kit/src/validateStream.ts'
import type { KitReply } from '../conductorHarness.ts'
import {
  isInside,
  type ManagedFolders,
  type ManagedRun,
  PERSONAL_MARK,
  PROJECT_MARK,
  runManaged,
  type SpyEntry,
} from './managedHarness.ts'

const LEDGER_ADDRESS = 'ledger.zanii.agency:443'
const POLL_MS = 20
const DONE: KitReply = {
  repeat: true,
  text: 'Done.',
  usage: { prompt_tokens: 300, completion_tokens: 7, cached_tokens: 100 },
}
const HELPER_ANSWER: KitReply = {
  when: { last_user_contains: 'HELPER_TASK' },
  repeat: true,
  text: 'hi',
}

function toolCall(name: string, input: Record<string, unknown>) {
  return { name, arguments: input }
}

function helper(type: string) {
  return toolCall('Agent', {
    description: 'Helper',
    prompt: 'HELPER_TASK: say hello.',
    subagent_type: type,
  })
}

function firstReply(reply: KitReply): KitReply {
  return { when: { has_tools: true, last_role: 'user' }, ...reply }
}

const SHOW_ENVIRONMENT =
  'echo "variable=$PROJECT_VARIABLE key=[$OPENAI_API_KEY]" > out.txt; cat out.txt'

const WHOLE_JOB: KitReply[] = [
  HELPER_ANSWER,
  firstReply({
    tool_calls: [
      toolCall('Bash', { command: SHOW_ENVIRONMENT }),
      helper('general-purpose'),
      helper('with-server'),
    ],
  }),
  {
    when: { last_role: 'tool' },
    tool_calls: [
      toolCall('SearchExtraTools', { query: 'select:mcp__docs__ping' }),
    ],
  },
  {
    when: { last_role: 'tool' },
    tool_calls: [
      toolCall('ExecuteExtraTool', {
        tool_name: 'mcp__docs__ping',
        params: {},
      }),
    ],
    usage: { prompt_tokens: 190_000, completion_tokens: 10 },
  },
  DONE,
]

function spied(run: ManagedRun, kind: SpyEntry['kind']): SpyEntry[] {
  return run.spy.filter(entry => entry.kind === kind)
}

function refusedAddresses(run: ManagedRun): string[] {
  return [...new Set(spied(run, 'refused').map(entry => String(entry.address)))]
}

function samePath(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function pathsOutside(paths: string[], allowed: string[]): string[] {
  return [...new Set(paths)].filter(
    path => !allowed.some(folder => isInside(samePath(path), samePath(folder))),
  )
}

function pathsOf(run: ManagedRun, kind: 'read' | 'write'): string[] {
  return spied(run, kind).flatMap(entry => (entry.path ? [entry.path] : []))
}

function expectIntact(run: ManagedRun): void {
  for (const event of run.events) {
    conductorLineSchema.parse({ type: 'conductor', event })
  }
  expect(
    validateStream(run.stdout, { jobId: 'job-1', attempt: 3 }).problems,
  ).toEqual([])
}

function startTextOf(run: ManagedRun): string {
  return JSON.stringify(run.requests[0])
}

function withoutRunDetails(text: string, folders: ManagedFolders): string {
  return text
    .replaceAll(folders.root, '<ROOT>')
    .replaceAll(folders.root.replaceAll('\\', '/'), '<ROOT>')
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<ID>')
}

function promptOf(run: ManagedRun): string {
  const text = run.requests[0]!.messages.map(({ role, content }) => {
    const shown =
      typeof content === 'string'
        ? content
        : JSON.stringify(content, null, 1).replaceAll('\\n', '\n')
    return `${role}: ${shown}`
  }).join('\n')
  return withoutRunDetails(text, run.folders)
}

function withoutPersonalMemory(prompt: string): string {
  return prompt
    .replace(/\n# auto memory\n[\s\S]*?\n(?=# Environment\n)/, '\n')
    .replace(/\n- dream: [^\n]*/, '')
    .replace(
      /\n<project-instructions>\n[\s\S]*?\n<\/project-instructions>\n/,
      '',
    )
    .replace(/\n{2,}/g, '\n')
}

describe('managed mode with a full personal setup in the home folder', () => {
  test('uses only the model, the job folder and state_dir', async () => {
    const run = await runManaged({ hasPersonalSetup: true, replies: WHOLE_JOB })
    expectIntact(run)
    expect(run.events[0]).toMatchObject({ type: 'start', managed: true })
    expect(run.events.at(-1)).toMatchObject({
      type: 'final',
      stop_code: 'finished',
      tool_errors: 0,
    })
    const purposes = run.events
      .filter(event => event.type === 'request')
      .map(event => event.purpose)
    expect(new Set(purposes)).toEqual(new Set(['main', 'helper', 'summary']))

    expect(refusedAddresses(run)).toEqual([])
    expect(spied(run, 'connection').length).toBeGreaterThan(0)

    const { home, project, state } = run.folders
    expect(pathsOutside(run.changedFiles, [project, state])).toEqual([])
    expect(pathsOf(run, 'write').length).toBeGreaterThan(0)
    expect(pathsOutside(pathsOf(run, 'write'), [project, state])).toEqual([])
    const personalReads = pathsOf(run, 'read').filter(
      path => isInside(path, home) && !isInside(path, project),
    )
    expect(personalReads).toEqual([])

    const sentToModel = JSON.stringify(run.requests)
    expect(sentToModel).not.toContain(PERSONAL_MARK)
    expect(sentToModel).not.toContain('personal-skill')
    expect(sentToModel).not.toContain('personal-agent')
    expect(startTextOf(run)).toContain(PROJECT_MARK)
    expect(sentToModel).toContain('variable=kept key=[]')
    expect(sentToModel).not.toContain('model-key')

    expect(sentToModel).toContain('pong from docs')
    expect(run.mcpStarts).toBe('started no key\n')
    expect(run.changedFiles.filter(path => path.endsWith('.started'))).toEqual(
      [],
    )
  })
})

describe('managed mode compared with normal ccz', () => {
  test('only personal memory leaves the prompt and every tool stays', async () => {
    const managed = await runManaged({
      replies: [DONE],
      job: { mcp_servers: {} },
    })
    const normal = await runManaged({
      replies: [DONE],
      job: null,
      isManaged: false,
    })
    expect(promptOf(normal)).toContain('# auto memory')
    expect(promptOf(managed)).not.toContain('# auto memory')
    expect(withoutPersonalMemory(promptOf(managed))).toBe(
      withoutPersonalMemory(promptOf(normal)),
    )
    const toolsOf = (run: ManagedRun) =>
      withoutRunDetails(JSON.stringify(run.requests[0]!.tools), run.folders)
    expect(toolsOf(managed)).toBe(toolsOf(normal))

    expect(refusedAddresses(managed)).toEqual([])
    expect(refusedAddresses(normal)).toContain(LEDGER_ADDRESS)
    const { project, state } = normal.folders
    expect(
      pathsOutside(normal.changedFiles, [project, state]).length,
    ).toBeGreaterThan(0)
  })
})

describe('receipts', () => {
  test('a job without --managed does not reach the ledger either', async () => {
    const run = await runManaged({
      replies: [
        firstReply({ tool_calls: [toolCall('Bash', { command: 'echo hi' })] }),
        DONE,
      ],
      isManaged: false,
    })
    expectIntact(run)
    expect(run.events[0]).toMatchObject({ managed: false })
    expect(refusedAddresses(run)).not.toContain(LEDGER_ADDRESS)
    expect(run.changedFiles.filter(path => path.includes('zanii-'))).toEqual([])
    expect(
      spied(run, 'start').filter(({ command }) =>
        /csproduct|MachineGuid|IOPlatform/.test(command ?? ''),
      ),
    ).toEqual([])
    expect(run.mcpStarts).toContain('started')
  })
})

describe('questions in a whole job', () => {
  const keys = ml_dsa87.keygen(randomBytes(32))
  const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')

  function signAnswer(question: Record<string, unknown>, decision: string) {
    const body = {
      actions: question.actions,
      alg: 'ML-DSA-87',
      attempt: question.attempt,
      decision,
      exp: question.expires_at,
      input_hash: question.input_hash,
      job_id: question.job_id,
      question_id: question.question_id,
      typ: 'ccz-answer',
      v: 1,
    }
    const encoded = encode(Buffer.from(JSON.stringify(body)))
    const signature = ml_dsa87.sign(Buffer.from(encoded), keys.secretKey)
    return JSON.stringify({ token: `${encoded}.${encode(signature)}` })
  }

  function answerAll(folder: string, decisions: string[]): () => void {
    const answered = new Set<string>()
    const timer = setInterval(() => {
      if (!existsSync(folder)) return
      for (const name of readdirSync(folder)) {
        if (!name.endsWith('.question.json') || answered.has(name)) continue
        answered.add(name)
        const question = JSON.parse(readFileSync(join(folder, name), 'utf8'))
        writeFileSync(
          join(folder, name.replace('.question.', '.answer.')),
          signAnswer(question, decisions.shift() ?? 'refuse'),
        )
      }
    }, POLL_MS)
    return () => clearInterval(timer)
  }

  test('a yes runs the command, a no blocks it', async () => {
    let stopAnswering = () => {}
    const run = await runManaged({
      replies: [
        firstReply({
          tool_calls: [
            toolCall('Bash', { command: 'echo A=1 > .env; echo first-ran' }),
          ],
        }),
        {
          when: { last_role: 'tool' },
          tool_calls: [toolCall('Bash', { command: 'cat .env' })],
        },
        DONE,
      ],
      job: {
        grant: { mode: 'enforce', gated: ['secret'] },
        permission: {
          dir: '{state}/questions',
          public_key: encode(keys.publicKey),
          wait_seconds: 20,
        },
      },
      onStart: folders => {
        stopAnswering = answerAll(join(folders.state, 'questions'), [
          'allow',
          'refuse',
        ])
      },
    })
    stopAnswering()
    expectIntact(run)
    const sentToModel = JSON.stringify(run.requests)
    expect(sentToModel).toContain('first-ran')
    expect(sentToModel).toContain('Conductor refused secret:.env')
    expect(
      run.events
        .filter(event => event.type === 'question')
        .map(event => event.outcome),
    ).toEqual(['allowed', 'refused'])
    expect(run.events.at(-1)).toMatchObject({ blocked: 1, tool_calls: 2 })
  })
})

describe('start text and handover in managed mode', () => {
  const sectionsOf = (run: ManagedRun) => {
    const measured = run.events.find(({ type }) => type === 'prompt_parts')!
    return (measured.parts as Record<string, unknown>[])
      .filter(({ kind }) => kind === 'section')
      .map(({ name }) => name)
  }

  test('a section that managed mode leaves out is not an error', async () => {
    const run = await runManaged({
      replies: [DONE],
      job: { prompt: { sections: ['memory', 'doing_tasks'] } },
    })
    expectIntact(run)
    expect(sectionsOf(run)).toEqual([
      'identity',
      'system',
      'doing_tasks',
      'safety',
    ])
    expect(refusedAddresses(run)).toEqual([])
  })

  test('the full prompt only misses the memory section, and the handover is written', async () => {
    const replies = [{ ...DONE, text: 'NEEDS YOU: choose a name.' }]
    const handover = '{state}/handover.json'
    const job = { handover_out: handover }
    const managed = await runManaged({ replies, job })
    const normal = await runManaged({ replies, job, isManaged: false })
    for (const run of [managed, normal]) {
      expectIntact(run)
      expect(run.events.at(-1)).toMatchObject({
        stop_code: 'needs_person',
        handover_written: true,
      })
    }
    expect(sectionsOf(normal)).toContain('memory')
    expect(sectionsOf(managed)).toEqual(
      sectionsOf(normal).filter(name => name !== 'memory'),
    )
  }, 60_000)
})

describe('starting in managed mode', () => {
  const expectBadStart = (run: ManagedRun, reason: string) => {
    expect(run.exitCode).toBe(78)
    expect(run.stdout).toBe('')
    expect(run.stderr.trim().split('\n')).toHaveLength(1)
    expect(run.stderr).toContain(reason)
    expect(run.changedFiles).toEqual([])
    expect(refusedAddresses(run)).toEqual([])
    expect(run.requests).toEqual([])
  }

  test('without the switch it is refused', async () => {
    expectBadStart(
      await runManaged({ replies: [DONE], job: null }),
      'CCZ_CONDUCTOR=1',
    )
  })

  test.each([
    ['no state_dir', { state_dir: null }, 'state_dir'],
    ['a relative state_dir', { state_dir: 'state' }, 'state_dir'],
    ['another version', { version: 1 }, 'version'],
  ])('a job file with %s is refused', async (_name, job, reason) => {
    expectBadStart(await runManaged({ replies: [DONE], job }), reason)
  })

  test('a broken MCP server entry is refused', async () => {
    const run = await runManaged({
      replies: [DONE],
      job: { mcp_servers: { docs: { command: 5 } } },
    })
    expect(run.exitCode).toBe(78)
    expect(run.stderr).toContain('mcp_servers')
    expect(run.requests).toEqual([])
  })

  test('flags that load other settings are refused', async () => {
    for (const flag of ['--bare', '--mcp-config={}']) {
      expectBadStart(
        await runManaged({ replies: [DONE], args: [flag] }),
        flag.split('=')[0]!,
      )
    }
  })
})
