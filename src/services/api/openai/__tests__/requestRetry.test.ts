import { describe, expect, test } from 'bun:test'
import {
  CONNECTION_WINDOW_MS,
  retryDelayMs,
  UNATTENDED_CONNECTION_WINDOW_MS,
} from '../requestRetry.js'

const first = { tries: 1, elapsedMs: 0, unattended: false }
const failure = (fields: object, message = 'failed') =>
  Object.assign(new Error(message), fields)

describe('retryDelayMs', () => {
  test('a lost connection is retried with growing waits until the window ends', () => {
    const lost = failure(
      { cause: failure({ code: 'ECONNREFUSED' }) },
      'Connection error.',
    )
    expect(retryDelayMs(lost, first)).toBe(2_000)
    expect(retryDelayMs(lost, { ...first, tries: 3 })).toBe(8_000)
    expect(retryDelayMs(lost, { ...first, tries: 20 })).toBe(30_000)
    const late = { ...first, tries: 9, elapsedMs: CONNECTION_WINDOW_MS }
    expect(retryDelayMs(lost, late)).toBeUndefined()
    expect(retryDelayMs(lost, { ...late, unattended: true })).toBe(30_000)
    expect(
      retryDelayMs(lost, {
        ...late,
        elapsedMs: UNATTENDED_CONNECTION_WINDOW_MS,
        unattended: true,
      }),
    ).toBeUndefined()
  })

  test('a busy server is retried a few times and its wait is respected', () => {
    const busy = failure({
      status: 503,
      headers: { get: () => '12' },
    })
    expect(retryDelayMs(busy, first)).toBe(12_000)
    expect(retryDelayMs(busy, { ...first, tries: 6 })).toBeUndefined()
  })

  test('errors that another try cannot fix are not retried', () => {
    for (const error of [
      failure({ status: 400 }),
      failure({ status: 401 }),
      failure({ status: 429 }, 'insufficient_quota'),
      failure({}, 'Request was aborted.'),
      failure(
        { cause: failure({ code: 'CERT_HAS_EXPIRED' }) },
        'Connection error.',
      ),
      new TypeError('x is not a function'),
    ])
      expect(retryDelayMs(error, first)).toBeUndefined()
  })
})
