import { describe, expect, test } from 'bun:test'
import { RequestRouter } from '../requestRouter.js'

describe('RequestRouter', () => {
  test('an answer goes to the session that asked, in any order', () => {
    const router = new RequestRouter()
    const first = router.start(10)
    const second = router.start(20)
    expect(router.finish(second)).toBe(20)
    expect(router.finish(first)).toBe(10)
    expect(router.finish(first)).toBeUndefined()
  })

  test('an answer without a number goes to the oldest waiting session', () => {
    const router = new RequestRouter()
    router.start(10)
    router.start(20)
    expect(router.finish(undefined)).toBe(10)
    expect(router.finish(undefined)).toBe(20)
  })

  test('a session that left is no longer waiting', () => {
    const router = new RequestRouter()
    router.start(10)
    router.start(20)
    router.forget(10)
    expect(router.finish(undefined)).toBe(20)
  })
})
