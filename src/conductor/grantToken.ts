import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'

export const GRANT_TOKEN_VERSION = 3
export const GRANT_ALGORITHM = 'ML-DSA-87'

export type GrantMap = Record<string, string[]>

export type GrantVerification =
  | { valid: true; grants: GrantMap; problem: null }
  | { valid: false; grants: null; problem: string }

type GrantCheckInput = {
  token: string | null | undefined
  publicKey: string | null | undefined
  jobId: string
  attempt: number | null
  nowSeconds: number
}

function invalid(problem: string): GrantVerification {
  return { valid: false, grants: null, problem }
}

export function decodeBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new Error('not base64url')
  }
  return new Uint8Array(Buffer.from(text, 'base64url'))
}

function readGrantMap(value: unknown): GrantMap | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  const grants: GrantMap = {}
  for (const [kind, targets] of Object.entries(value)) {
    if (
      !Array.isArray(targets) ||
      !targets.every(target => typeof target === 'string')
    ) {
      return null
    }
    grants[kind] = targets
  }
  return grants
}

export function signatureIsValid(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
): boolean {
  try {
    return ml_dsa87.verify(signature, message, publicKey)
  } catch {
    return false
  }
}

function checkClaims(
  body: Record<string, unknown>,
  input: GrantCheckInput,
): string | null {
  if (body.v !== GRANT_TOKEN_VERSION) return 'token version is not 3'
  if (body.alg !== GRANT_ALGORITHM) return 'token algorithm is not ML-DSA-87'
  if (body.sub !== `job:${input.jobId}`) return 'token subject is another job'
  if (body.att !== undefined && body.att !== String(input.attempt)) {
    return 'token attempt does not match'
  }
  if (typeof body.exp !== 'number' || body.exp <= input.nowSeconds) {
    return 'token expired'
  }
  return null
}

export function verifyGrantToken(input: GrantCheckInput): GrantVerification {
  if (!input.token) return invalid('no grant token')
  if (!input.publicKey) return invalid('no grant public key')
  const parts = input.token.split('.')
  if (parts.length !== 2) return invalid('token is not body.signature')
  const [encodedBody, encodedSignature] = parts as [string, string]
  let body: unknown
  let signature: Uint8Array
  let publicKey: Uint8Array
  try {
    body = JSON.parse(
      Buffer.from(decodeBase64Url(encodedBody)).toString('utf8'),
    )
    signature = decodeBase64Url(encodedSignature)
    publicKey = decodeBase64Url(input.publicKey)
  } catch {
    return invalid('token cannot be decoded')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return invalid('token body is not an object')
  }
  const bodyRecord = body as Record<string, unknown>
  if (bodyRecord.v !== GRANT_TOKEN_VERSION)
    return invalid('token version is not 3')
  if (bodyRecord.alg !== GRANT_ALGORITHM) {
    return invalid('token algorithm is not ML-DSA-87')
  }
  const message = new TextEncoder().encode(encodedBody)
  if (!signatureIsValid(signature, message, publicKey)) {
    return invalid('token signature is invalid')
  }
  const claimProblem = checkClaims(bodyRecord, input)
  if (claimProblem) return invalid(claimProblem)
  const grants = readGrantMap(bodyRecord.grants)
  if (!grants) return invalid('token grants are malformed')
  return { valid: true, grants, problem: null }
}
