import { describe, expect, test } from 'bun:test'
import { acquireServerSlot } from '../serverProfile.js'

describe('acquireServerSlot', () => {
  test('requests over the limit wait for their turn, in order', async () => {
    const server = { baseUrl: 'http://one', maxParallel: 1 }
    const order: string[] = []
    const run = async (name: string) => {
      const release = await acquireServerSlot(server)
      order.push(`${name} starts`)
      await Bun.sleep(5)
      order.push(`${name} ends`)
      release()
      release()
    }
    await Promise.all([run('a'), run('b'), run('c')])
    expect(order).toEqual([
      'a starts',
      'a ends',
      'b starts',
      'b ends',
      'c starts',
      'c ends',
    ])
  })

  test('a cancelled request leaves the line', async () => {
    const server = { baseUrl: 'http://two', maxParallel: 1 }
    const release = await acquireServerSlot(server)
    const stop = new AbortController()
    const waiting = acquireServerSlot(server, stop.signal)
    stop.abort(new Error('stopped'))
    await expect(waiting).rejects.toThrow('stopped')
    release()
    const next = await acquireServerSlot(server)
    next()
  })

  test('without a limit nothing waits', async () => {
    const server = { baseUrl: 'http://three' }
    await Promise.all([acquireServerSlot(server), acquireServerSlot(server)])
  })
})
