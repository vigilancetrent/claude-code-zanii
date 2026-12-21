import { expect, test } from 'bun:test'
import { watchForIdleAgent } from '../idleWatch.js'

test('an agent without activity is stopped, an active one is not', async () => {
  const quiet = new AbortController()
  const busy = new AbortController()
  const quietWatch = watchForIdleAgent(quiet, 'debugger', 40)
  const busyWatch = watchForIdleAgent(busy, 'debugger', 40)
  for (let i = 0; i < 6; i++) {
    await Bun.sleep(15)
    busyWatch.active()
  }
  busyWatch.stop()
  quietWatch.stop()
  expect(quiet.signal.aborted).toBe(true)
  await Bun.sleep(50)
  expect(busy.signal.aborted).toBe(false)
})
