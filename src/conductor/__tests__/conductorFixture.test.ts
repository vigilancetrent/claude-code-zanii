import { describe, expect, test } from 'bun:test'
import fixture from './fixtures/ccz_grant_v3.json'
import { verifyGrantToken } from '../grantToken.js'

const NOW_SECONDS = 1_800_000_000

function check(token: string, jobId = fixture.job_id) {
  return verifyGrantToken({
    token,
    publicKey: fixture.public_key,
    jobId,
    attempt: fixture.attempt,
    nowSeconds: NOW_SECONDS,
  })
}

describe('a grant signed by Conductor in Python', () => {
  test('verifies in ccz', () => {
    const result = check(fixture.valid_token)
    expect(result.problem).toBeNull()
    expect(result.valid).toBe(true)
  })

  test('is refused when tampered', () => {
    expect(check(fixture.tampered_token).valid).toBe(false)
  })

  test('is refused for another job', () => {
    expect(check(fixture.valid_token, 'other-job').valid).toBe(false)
  })
})
