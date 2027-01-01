import { afterEach, describe, expect, test } from 'bun:test'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { randomBytes } from 'crypto'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { type ConductorQuestion, verifyAnswer } from '../answerToken.js'
import { canonicalHash } from '../events.js'
import { conductorLineSchema } from '../eventSchema.js'
import { parseConductorJob } from '../jobFile.js'
import { setPollPauseForTests } from '../questions.js'
import {
  conductorCheckToolCall,
  resetConductorSessionForTests,
  startConductorSession,
} from '../session.js'
import fixture from './fixtures/ccz_answer_v1.json'

const POLL_MS = 10
const PUSH = { command: 'git push origin main' }
const conductorKeys = ml_dsa87.keygen(randomBytes(32))
const otherKeys = ml_dsa87.keygen(randomBytes(32))
const folders: string[] = []
const lines: string[] = []

type AnswerBody = Record<string, unknown>
type Answerer = (question: ConductorQuestion, answerPath: string) => void

function encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function bodyFor(
  question: ConductorQuestion,
  changes: AnswerBody = {},
): AnswerBody {
  return {
    v: 1,
    alg: 'ML-DSA-87',
    typ: 'ccz-answer',
    question_id: question.question_id,
    job_id: question.job_id,
    attempt: question.attempt,
    input_hash: question.input_hash,
    actions: question.actions,
    decision: 'allow',
    exp: question.expires_at,
    ...changes,
  }
}

function sign(body: AnswerBody, secretKey = conductorKeys.secretKey): string {
  const sorted = Object.fromEntries(
    Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1)),
  )
  const encodedBody = encode(new TextEncoder().encode(JSON.stringify(sorted)))
  const signature = ml_dsa87.sign(
    new TextEncoder().encode(encodedBody),
    secretKey,
  )
  return `${encodedBody}.${encode(signature)}`
}

function writeAnswer(path: string, content: string): void {
  writeFileSync(`${path}.tmp`, content)
  renameSync(`${path}.tmp`, path)
}

function answerWith(path: string, token: string): void {
  writeAnswer(path, JSON.stringify({ token }))
}

async function startJob(options: {
  waitSeconds?: number
  grant?: Record<string, unknown>
}): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), 'ccz-question-'))
  folders.push(folder)
  const questionFolder = join(folder, 'questions')
  const job = parseConductorJob(
    JSON.stringify({
      version: 2,
      job_id: 'q-1',
      attempt: 2,
      events_path: join(folder, 'events.jsonl'),
      grant: {
        mode: 'enforce',
        gated: ['push', 'net', 'secret'],
        ...options.grant,
      },
      sentinel: {
        mode: 'hold',
        patterns: [
          {
            id: 'never',
            on: 'command',
            match: 'forbidden',
            severity: 'critical',
          },
        ],
      },
      permission: {
        dir: questionFolder,
        public_key: encode(conductorKeys.publicKey),
        wait_seconds: options.waitSeconds ?? 20,
      },
    }),
  )
  await startConductorSession(job, 'test', {
    writeLine: line => lines.push(line),
  })
  return questionFolder
}

function questionsIn(folder: string): ConductorQuestion[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter(name => name.endsWith('.question.json'))
    .map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')))
}

async function answerQuestions(
  folder: string,
  answer: Answerer,
  isDone: () => boolean,
): Promise<void> {
  const seen = new Set<string>()
  while (!isDone()) {
    for (const question of questionsIn(folder)) {
      if (seen.has(question.question_id)) continue
      seen.add(question.question_id)
      answer(question, join(folder, `${question.question_id}.answer.json`))
    }
    await Bun.sleep(POLL_MS)
  }
}

async function callAndAnswer(
  folder: string,
  answer: Answerer,
  input: Record<string, unknown> = PUSH,
  signal?: AbortSignal,
): Promise<string | null> {
  let isDone = false
  const answering = answerQuestions(folder, answer, () => isDone)
  const denial = await conductorCheckToolCall(
    'call-1',
    'Bash',
    input,
    '/w',
    signal,
  )
  isDone = true
  await answering
  return denial
}

function eventsOf(type: string): Record<string, unknown>[] {
  return lines
    .map(line => conductorLineSchema.parse(JSON.parse(line)).event)
    .filter(event => event.type === type) as unknown as Record<
    string,
    unknown
  >[]
}

afterEach(() => {
  setPollPauseForTests(null)
  resetConductorSessionForTests()
  lines.length = 0
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true })
})

describe('questions to Conductor', () => {
  test('a yes lets the call run and the question has the agreed fields', async () => {
    const folder = await startJob({})
    const asked: ConductorQuestion[] = []
    const denial = await callAndAnswer(folder, (question, path) => {
      asked.push(question)
      answerWith(path, sign(bodyFor(question)))
    })
    expect(denial).toBeNull()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toEqual({
      version: 2,
      question_id: expect.stringMatching(/^[0-9a-f]{64}$/),
      job_id: 'q-1',
      attempt: 2,
      tool: 'Bash',
      actions: [{ kind: 'push', target: 'origin' }],
      input_hash: canonicalHash(PUSH),
      input_preview: PUSH.command,
      asked_at: expect.any(Number),
      expires_at: expect.any(Number),
    })
    expect(readdirSync(folder).filter(name => name.endsWith('.tmp'))).toEqual(
      [],
    )
    expect(eventsOf('question')).toEqual([
      expect.objectContaining({
        question_id: asked[0]!.question_id,
        kind: 'push',
        target: 'origin',
        outcome: 'allowed',
      }),
    ])
    expect(eventsOf('grant')).toEqual([
      expect.objectContaining({
        call_id: 'call-1',
        decision: 'allow',
        source: 'question',
      }),
    ])
  })

  test('a no refuses the call at once', async () => {
    const folder = await startJob({})
    const denial = await callAndAnswer(folder, (question, path) =>
      answerWith(path, sign(bodyFor(question, { decision: 'refuse' }))),
    )
    expect(denial).toBe('Conductor refused push:origin')
    expect(eventsOf('question')[0]).toMatchObject({ outcome: 'refused' })
    expect(eventsOf('grant')[0]).toMatchObject({ decision: 'deny' })
  })

  test('no answer in time is a refusal and a late answer changes nothing', async () => {
    const folder = await startJob({ waitSeconds: 0.2 })
    const denial = await callAndAnswer(folder, () => {})
    expect(denial).toBe('Conductor gave no answer for push:origin')
    expect(eventsOf('question')[0]).toMatchObject({ outcome: 'no_answer' })
    const late = questionsIn(folder)[0]!
    answerWith(
      join(folder, `${late.question_id}.answer.json`),
      sign(bodyFor(late, { exp: late.expires_at + 1000 })),
    )
    expect(await callAndAnswer(folder, () => {})).toContain('no answer')
  })

  const wrongAnswers: [string, (question: ConductorQuestion) => string][] = [
    ['another key', q => sign(bodyFor(q), otherKeys.secretKey)],
    [
      'another question',
      q => sign(bodyFor(q, { question_id: 'f'.repeat(64) })),
    ],
    ['another job', q => sign(bodyFor(q, { job_id: 'q-2' }))],
    ['another attempt', q => sign(bodyFor(q, { attempt: 7 }))],
    ['another input', q => sign(bodyFor(q, { input_hash: '0'.repeat(64) }))],
    [
      'a changed action',
      q => sign(bodyFor(q, { actions: [{ kind: 'push', target: 'evil' }] })),
    ],
    [
      'an added action',
      q =>
        sign(
          bodyFor(q, {
            actions: [...q.actions, { kind: 'net', target: 'evil.test' }],
          }),
        ),
    ],
    ['an expired answer', q => sign(bodyFor(q, { exp: 1 }))],
    ['another token type', q => sign(bodyFor(q, { typ: 'grant' }))],
    ['an unknown decision', q => sign(bodyFor(q, { decision: 'maybe' }))],
    ['an extra field', q => sign(bodyFor(q, { note: 'x' }))],
  ]

  test.each(wrongAnswers)('%s is not accepted', async (_name, makeToken) => {
    const question = { ...fixture.question, version: 2 } as ConductorQuestion
    const publicKey = encode(conductorKeys.publicKey)
    expect(verifyAnswer(sign(bodyFor(question)), publicKey, question, 2)).toBe(
      'allow',
    )
    expect(verifyAnswer(makeToken(question), publicKey, question, 2)).toBeNull()
  })

  test.each([
    [
      'forged',
      (q: ConductorQuestion) =>
        JSON.stringify({ token: sign(bodyFor(q), otherKeys.secretKey) }),
    ],
    ['unreadable', () => '{"token":'],
    ['oversized', () => JSON.stringify({ token: 'x'.repeat(300 * 1024) })],
  ] as [
    string,
    (question: ConductorQuestion) => string,
  ][])('a %s answer does not end the wait, and a good one after it counts', async (_name, makeContent) => {
    const folder = await startJob({})
    const answersInOrder = [
      makeContent,
      (question: ConductorQuestion) =>
        JSON.stringify({ token: sign(bodyFor(question)) }),
    ]
    let pausesBetweenReads = 0
    setPollPauseForTests(async () => {
      const [question] = questionsIn(folder)
      const nextAnswer = answersInOrder[pausesBetweenReads++]
      if (!question || !nextAnswer) {
        await Bun.sleep(POLL_MS)
        return
      }
      writeAnswer(
        join(folder, `${question.question_id}.answer.json`),
        nextAnswer(question),
      )
    })
    const denial = await conductorCheckToolCall('call-1', 'Bash', PUSH, '/w')
    expect(denial).toBeNull()
    expect(pausesBetweenReads).toBe(2)
    expect(eventsOf('question')[0]).toMatchObject({ outcome: 'allowed' })
  })

  test('only bad answers until the deadline is bad_answer', async () => {
    const folder = await startJob({ waitSeconds: 0.2 })
    const denial = await callAndAnswer(folder, (question, path) =>
      answerWith(path, sign(bodyFor(question), otherKeys.secretKey)),
    )
    expect(denial).toBe('Conductor gave no valid answer for push:origin')
    expect(eventsOf('question')[0]).toMatchObject({ outcome: 'bad_answer' })
  })

  test('an answer works once', async () => {
    const folder = await startJob({ waitSeconds: 0.5 })
    let firstToken = ''
    await callAndAnswer(folder, (question, path) => {
      firstToken = sign(bodyFor(question))
      answerWith(path, firstToken)
    })
    const denial = await callAndAnswer(folder, (_question, path) =>
      answerWith(path, firstToken),
    )
    expect(denial).toContain('no valid answer')
    expect(new Set(questionsIn(folder).map(q => q.question_id)).size).toBe(2)
  })

  test('all missing actions are in one question', async () => {
    const folder = await startJob({})
    const input = { command: 'cat .env && curl https://x.test && git push up' }
    const denial = await callAndAnswer(
      folder,
      (question, path) => answerWith(path, sign(bodyFor(question))),
      input,
    )
    expect(denial).toBeNull()
    const actions = [
      { kind: 'push', target: 'up' },
      { kind: 'net', target: 'x.test' },
      { kind: 'secret', target: '.env' },
    ]
    expect(questionsIn(folder).map(question => question.actions)).toEqual([
      actions,
    ])
    expect(eventsOf('question')).toHaveLength(1)
    expect(eventsOf('question')[0]).toMatchObject(actions[0]!)
    expect(
      eventsOf('grant').map(({ kind, target }) => ({ kind, target })),
    ).toEqual(actions)
  })

  test('an interrupt ends the wait at once', async () => {
    const folder = await startJob({ waitSeconds: 60 })
    const controller = new AbortController()
    const startedAt = Date.now()
    const denial = await callAndAnswer(
      folder,
      () => controller.abort(),
      PUSH,
      controller.signal,
    )
    expect(denial).toContain('no answer')
    expect(Date.now() - startedAt).toBeLessThan(5_000)
  })

  test('waiting does not block another helper', async () => {
    const folder = await startJob({ waitSeconds: 60 })
    const controller = new AbortController()
    const waiting = conductorCheckToolCall(
      'call-1',
      'Bash',
      PUSH,
      '/w',
      controller.signal,
    )
    while (questionsIn(folder).length === 0) await Bun.sleep(POLL_MS)
    expect(
      await conductorCheckToolCall('call-2', 'Bash', { command: 'ls' }, '/w'),
    ).toBeNull()
    controller.abort()
    await waiting
  })

  test('Sentinel blocks without a question', async () => {
    const folder = await startJob({})
    const denial = await conductorCheckToolCall(
      'call-1',
      'Bash',
      { command: 'git push forbidden' },
      '/w',
    )
    expect(denial).toBe('Blocked by Conductor Sentinel: never')
    expect(questionsIn(folder)).toEqual([])
    expect(eventsOf('grant')[0]).toMatchObject({ decision: 'deny' })
  })

  test('log mode asks nothing', async () => {
    const folder = await startJob({ grant: { mode: 'log' } })
    expect(
      await conductorCheckToolCall('call-1', 'Bash', PUSH, '/w'),
    ).toBeNull()
    expect(questionsIn(folder)).toEqual([])
    expect(eventsOf('grant')[0]).toMatchObject({ decision: 'log' })
  })

  test('a long preview is redacted and shows that it was cut', async () => {
    const folder = await startJob({ waitSeconds: 0.2 })
    const command = `git push origin token=abcdefghijklmnop1234 ${'x'.repeat(900)}`
    await callAndAnswer(folder, () => {}, { command })
    const preview = questionsIn(folder)[0]!.input_preview
    expect(preview).toHaveLength(500)
    expect(preview.endsWith('…')).toBe(true)
    expect(preview).not.toContain('abcdefghijklmnop1234')
  })
})

describe("Conductor's own answers", () => {
  const question = fixture.question as ConductorQuestion
  const check = (answer: { token: string }, asked = question) =>
    verifyAnswer(answer.token, fixture.public_key, asked, asked.asked_at)

  test('the input hash is the same on both sides', () => {
    expect(canonicalHash(fixture.input)).toBe(question.input_hash)
  })

  test('yes and no are read, everything else is refused', () => {
    expect(check(fixture.allow_answer)).toBe('allow')
    expect(check(fixture.refuse_answer)).toBe('refuse')
    expect(check(fixture.tampered_answer)).toBeNull()
    expect(check(fixture.other_question_answer)).toBeNull()
    expect(check(fixture.grant_token_as_answer)).toBeNull()
    expect(
      check(
        fixture.other_question_answer,
        fixture.other_question as ConductorQuestion,
      ),
    ).toBe('allow')
    expect(
      verifyAnswer(
        fixture.allow_answer.token,
        fixture.public_key,
        question,
        question.expires_at,
      ),
    ).toBeNull()
  })
})
