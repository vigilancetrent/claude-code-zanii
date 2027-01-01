import isEqual from 'lodash-es/isEqual.js'
import { z } from 'zod/v4'
import type { ConductorAction } from './actions.js'
import {
  decodeBase64Url,
  GRANT_ALGORITHM,
  signatureIsValid,
} from './grantToken.js'

export type ConductorQuestion = {
  version: 2
  question_id: string
  job_id: string
  attempt: number
  tool: string
  actions: ConductorAction[]
  input_hash: string
  input_preview: string
  asked_at: number
  expires_at: number
}

export type AnswerDecision = 'allow' | 'refuse'

const answerBodySchema = z.strictObject({
  v: z.literal(1),
  alg: z.literal(GRANT_ALGORITHM),
  typ: z.literal('ccz-answer'),
  question_id: z.string(),
  job_id: z.string(),
  attempt: z.number().int(),
  input_hash: z.string(),
  actions: z.array(z.strictObject({ kind: z.string(), target: z.string() })),
  decision: z.enum(['allow', 'refuse']),
  exp: z.number().int(),
})

function readSignedBody(token: string, publicKey: string): unknown {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encodedBody, encodedSignature] = parts as [string, string]
  try {
    const isSigned = signatureIsValid(
      decodeBase64Url(encodedSignature),
      new TextEncoder().encode(encodedBody),
      decodeBase64Url(publicKey),
    )
    if (!isSigned) return null
    return JSON.parse(
      Buffer.from(decodeBase64Url(encodedBody)).toString('utf8'),
    )
  } catch {
    return null
  }
}

export function verifyAnswer(
  token: string,
  publicKey: string,
  question: ConductorQuestion,
  nowSeconds: number,
): AnswerDecision | null {
  const parsed = answerBodySchema.safeParse(readSignedBody(token, publicKey))
  if (!parsed.success) return null
  const answer = parsed.data
  const isForThisQuestion =
    answer.question_id === question.question_id &&
    answer.job_id === question.job_id &&
    answer.attempt === question.attempt &&
    answer.input_hash === question.input_hash &&
    isEqual(answer.actions, question.actions)
  if (!isForThisQuestion || answer.exp <= nowSeconds) return null
  return answer.decision
}
