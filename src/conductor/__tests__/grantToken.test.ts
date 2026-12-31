import { describe, expect, test } from 'bun:test'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { verifyGrantToken } from '../grantToken.js'

const keys = ml_dsa87.keygen()
const otherKeys = ml_dsa87.keygen()
const NOW = 1_800_000_000
const JOB_ID = 'q-123'

function sortedJson(value: Record<string, unknown>): string {
  const sorted = Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, value[key]]),
  )
  return JSON.stringify(sorted)
}

function encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function makeBody(overrides: Record<string, unknown> = {}) {
  return {
    v: 3,
    alg: 'ML-DSA-87',
    sub: `job:${JOB_ID}`,
    grants: { push: ['origin'], net: ['*.example.com'] },
    iat: NOW - 10,
    exp: NOW + 600,
    n: 'nonce-1',
    att: '1',
    ...overrides,
  }
}

function signToken(
  body: Record<string, unknown>,
  secretKey: Uint8Array = keys.secretKey,
): string {
  const encodedBody = Buffer.from(sortedJson(body), 'utf8').toString(
    'base64url',
  )
  const signature = ml_dsa87.sign(
    new TextEncoder().encode(encodedBody),
    secretKey,
  )
  return `${encodedBody}.${encode(signature)}`
}

function check(token: string, attempt: number | null = 1) {
  return verifyGrantToken({
    token,
    publicKey: encode(keys.publicKey),
    jobId: JOB_ID,
    attempt,
    nowSeconds: NOW,
  })
}

describe('verifyGrantToken', () => {
  test('accepts a valid v3 ML-DSA-87 token', () => {
    const result = check(signToken(makeBody()))
    expect(result.valid).toBe(true)
    expect(result.grants).toEqual({ push: ['origin'], net: ['*.example.com'] })
  })

  test('accepts a token without att', () => {
    const { att: _unused, ...body } = makeBody()
    expect(check(signToken(body), null).valid).toBe(true)
  })

  test('rejects a token for another job', () => {
    const result = check(signToken(makeBody({ sub: 'job:other' })))
    expect(result.valid).toBe(false)
    expect(result.problem).toContain('subject')
  })

  test('rejects a token for another attempt', () => {
    expect(check(signToken(makeBody({ att: '2' }))).valid).toBe(false)
  })

  test('rejects an expired token', () => {
    const result = check(signToken(makeBody({ exp: NOW - 1 })))
    expect(result.problem).toBe('token expired')
  })

  test('rejects a tampered body', () => {
    const token = signToken(makeBody())
    const [, signature] = token.split('.')
    const forgedBody = Buffer.from(
      sortedJson(makeBody({ grants: { push: ['*'] } })),
      'utf8',
    ).toString('base64url')
    expect(check(`${forgedBody}.${signature}`).problem).toBe(
      'token signature is invalid',
    )
  })

  test('rejects a token signed by another key', () => {
    expect(check(signToken(makeBody(), otherKeys.secretKey)).valid).toBe(false)
  })

  test('rejects a wrong algorithm', () => {
    expect(check(signToken(makeBody({ alg: 'Ed25519' }))).problem).toBe(
      'token algorithm is not ML-DSA-87',
    )
  })

  test('rejects a v2 token', () => {
    expect(check(signToken(makeBody({ v: 2 }))).problem).toBe(
      'token version is not 3',
    )
  })

  test('rejects garbage and missing input without throwing', () => {
    expect(check('not-a-token').valid).toBe(false)
    expect(check('a.b.c').valid).toBe(false)
    expect(check('!!!.???').valid).toBe(false)
    expect(
      verifyGrantToken({
        token: null,
        publicKey: null,
        jobId: JOB_ID,
        attempt: 1,
        nowSeconds: NOW,
      }).valid,
    ).toBe(false)
  })
})
