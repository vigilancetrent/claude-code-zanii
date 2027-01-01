import { randomBytes } from 'crypto'
import { constants } from 'fs'
import { mkdir, open, rename, writeFile } from 'fs/promises'
import { join } from 'path'
import { setTimeout as delay } from 'timers/promises'
import type { ConductorAction } from './actions.js'
import {
  type AnswerDecision,
  type ConductorQuestion,
  verifyAnswer,
} from './answerToken.js'
import { canonicalHash, redactForEvents } from './events.js'
import type { ConductorEventFields } from './eventSchema.js'
import type { ConductorJob } from './jobFile.js'

const QUESTION_VERSION = 2
const QUESTION_ID_BYTES = 32
const PREVIEW_MAX_CHARS = 500
const CUT_MARK = '…'
const POLL_MS = 100
const ANSWER_MAX_BYTES = 256 * 1024
const READ_WITHOUT_WAITING = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)

export type PermissionConfig = NonNullable<ConductorJob['permission']>
export type QuestionOutcome = ConductorEventFields<'question'>['outcome']

export type QuestionRequest = {
  permission: PermissionConfig
  jobId: string
  attempt: number
  tool: string
  input: Record<string, unknown>
  actions: ConductorAction[]
  signals: AbortSignal[]
}

export type QuestionResult = {
  questionId: string
  outcome: QuestionOutcome
  waitedMs: number
}

type PollPause = (stopSignal: AbortSignal) => Promise<void>

const timedPollPause: PollPause = stopSignal =>
  delay(POLL_MS, undefined, { signal: stopSignal }).then(
    () => {},
    () => {},
  )
let pollPause = timedPollPause

export function setPollPauseForTests(pause: PollPause | null): void {
  pollPause = pause ?? timedPollPause
}

function previewOf(input: Record<string, unknown>): string {
  const shown =
    typeof input.command === 'string' ? input.command : JSON.stringify(input)
  const redacted = redactForEvents(shown, PREVIEW_MAX_CHARS + 1)
  if (redacted.length <= PREVIEW_MAX_CHARS) return redacted
  return redacted.slice(0, PREVIEW_MAX_CHARS - CUT_MARK.length) + CUT_MARK
}

function buildQuestion(request: QuestionRequest): ConductorQuestion {
  const now = Date.now() / 1000
  return {
    version: QUESTION_VERSION,
    question_id: randomBytes(QUESTION_ID_BYTES).toString('hex'),
    job_id: request.jobId,
    attempt: request.attempt,
    tool: request.tool,
    actions: request.actions,
    input_hash: canonicalHash(request.input),
    input_preview: previewOf(request.input),
    asked_at: Math.floor(now),
    expires_at: Math.ceil(now + request.permission.wait_seconds),
  }
}

async function writeQuestion(
  dir: string,
  question: ConductorQuestion,
): Promise<void> {
  await mkdir(dir, { recursive: true })
  const temporaryPath = join(dir, `${question.question_id}.question.tmp`)
  await writeFile(temporaryPath, JSON.stringify(question), { flag: 'wx' })
  await rename(
    temporaryPath,
    join(dir, `${question.question_id}.question.json`),
  )
}

async function readAnswerText(path: string): Promise<string | null> {
  const file = await open(path, READ_WITHOUT_WAITING).catch(() => null)
  if (!file) return null
  try {
    const { size } = await file.stat()
    if (size > ANSWER_MAX_BYTES) return ''
    const buffer = Buffer.alloc(size)
    const { bytesRead } = await file.read(buffer, 0, size, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await file.close()
  }
}

function tokenOf(answerText: string): string | null {
  try {
    const answer: unknown = JSON.parse(answerText)
    const token = (answer as { token?: unknown } | null)?.token
    return typeof token === 'string' ? token : null
  } catch {
    return null
  }
}

async function waitForAnswer(
  question: ConductorQuestion,
  permission: PermissionConfig,
  stopSignal: AbortSignal,
): Promise<QuestionOutcome> {
  const answerPath = join(permission.dir, `${question.question_id}.answer.json`)
  let lastBadAnswer: string | null = null
  const secondsNow = () => Date.now() / 1000
  while (!stopSignal.aborted && secondsNow() < question.expires_at) {
    const answerText = await readAnswerText(answerPath)
    if (answerText !== null && answerText !== lastBadAnswer) {
      const decision = decisionIn(answerText, permission, question)
      if (stopSignal.aborted) return 'no_answer'
      if (decision) return decision === 'allow' ? 'allowed' : 'refused'
      lastBadAnswer = answerText
    }
    await pollPause(stopSignal)
  }
  return lastBadAnswer === null ? 'no_answer' : 'bad_answer'
}

function decisionIn(
  answerText: string,
  permission: PermissionConfig,
  question: ConductorQuestion,
): AnswerDecision | null {
  const token = tokenOf(answerText)
  if (token === null) return null
  return verifyAnswer(token, permission.public_key, question, Date.now() / 1000)
}

export async function askConductor(
  request: QuestionRequest,
): Promise<QuestionResult> {
  const startedAt = performance.now()
  const question = buildQuestion(request)
  let outcome: QuestionOutcome = 'no_answer'
  try {
    await writeQuestion(request.permission.dir, question)
    outcome = await waitForAnswer(
      question,
      request.permission,
      AbortSignal.any(request.signals),
    )
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    process.stderr.write(`ccz: cannot ask Conductor: ${reason}\n`)
  }
  return {
    questionId: question.question_id,
    outcome,
    waitedMs: Math.round(performance.now() - startedAt),
  }
}
