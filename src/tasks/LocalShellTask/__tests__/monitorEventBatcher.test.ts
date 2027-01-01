import { describe, expect, test } from 'bun:test'
import {
  createMonitorEventBatcher,
  MONITOR_BATCH_WINDOW_MS,
  MONITOR_MAX_EVENTS_PER_WINDOW,
  MONITOR_MAX_LINE_CHARS,
  MONITOR_MAX_LINES_PER_EVENT,
  MONITOR_MIN_EVENT_GAP_MS,
  MONITOR_RATE_WINDOW_MS,
  type MonitorEventBatch,
} from '../monitorEventBatcher.js'

function setup(startTime = 0) {
  const batches: MonitorEventBatch[] = []
  let floods = 0
  const clock = { time: startTime }
  const batcher = createMonitorEventBatcher({
    onBatch: batch => batches.push(batch),
    onFlood: () => floods++,
    now: () => clock.time,
  })
  return { batches, batcher, clock, floodCount: () => floods }
}

describe('createMonitorEventBatcher', () => {
  test('joins split chunks into whole lines and holds the unfinished one', () => {
    const { batches, batcher } = setup()
    batcher.push('err')
    batcher.push('or one\r\nsecond li')
    batcher.flushRemaining()
    expect(batches).toEqual([
      { lines: ['error one', 'second li'], droppedLineCount: 0 },
    ])
  })

  test('delivers lines printed close together as one event after the window', async () => {
    const { batches, batcher } = setup()
    batcher.push('a\n')
    batcher.push('b\n')
    expect(batches).toHaveLength(0)
    await Bun.sleep(MONITOR_BATCH_WINDOW_MS + 100)
    expect(batches).toEqual([{ lines: ['a', 'b'], droppedLineCount: 0 }])
    expect(batcher.eventCount()).toBe(1)
  })

  test('holds the next event until the minimum gap has passed', async () => {
    const batches: MonitorEventBatch[] = []
    const batcher = createMonitorEventBatcher({
      onBatch: batch => batches.push(batch),
      onFlood: () => {},
    })
    batcher.push('first\n')
    await Bun.sleep(MONITOR_BATCH_WINDOW_MS + 100)
    batcher.push('second\n')
    batcher.push('third\n')
    await Bun.sleep(MONITOR_BATCH_WINDOW_MS + 100)
    expect(batches).toHaveLength(1)
    await Bun.sleep(MONITOR_MIN_EVENT_GAP_MS)
    expect(batches[1]).toEqual({
      lines: ['second', 'third'],
      droppedLineCount: 0,
    })
    batcher.stop()
  })

  test('skips blank lines and sends nothing when there is no text', () => {
    const { batches, batcher } = setup()
    batcher.push('\n   \n\n')
    batcher.flushRemaining()
    expect(batches).toHaveLength(0)
  })

  test('cuts long lines and counts lines beyond the per event limit', () => {
    const { batches, batcher } = setup()
    const extraLines = 5
    batcher.push(`${'x'.repeat(MONITOR_MAX_LINE_CHARS + 50)}\n`)
    batcher.push('line\n'.repeat(MONITOR_MAX_LINES_PER_EVENT - 1 + extraLines))
    batcher.flushRemaining()
    expect(batches[0].lines).toHaveLength(MONITOR_MAX_LINES_PER_EVENT)
    expect(batches[0].lines[0]).toBe(
      `${'x'.repeat(MONITOR_MAX_LINE_CHARS)} [line cut]`,
    )
    expect(batches[0].droppedLineCount).toBe(extraLines)
  })

  test('reports a flood once the event limit is passed and then stays silent', () => {
    const { batches, batcher, floodCount } = setup()
    for (let index = 0; index <= MONITOR_MAX_EVENTS_PER_WINDOW; index++) {
      batcher.push(`event ${index}\n`)
      batcher.flushRemaining()
    }
    batcher.push('late\n')
    batcher.flushRemaining()
    expect(batches).toHaveLength(MONITOR_MAX_EVENTS_PER_WINDOW)
    expect(floodCount()).toBe(1)
  })

  test('allows a steady slow stream that stays under the limit', () => {
    const { batches, batcher, clock, floodCount } = setup()
    const total = MONITOR_MAX_EVENTS_PER_WINDOW * 3
    const gap = MONITOR_RATE_WINDOW_MS / MONITOR_MAX_EVENTS_PER_WINDOW + 1
    for (let index = 0; index < total; index++) {
      clock.time += gap
      batcher.push(`event ${index}\n`)
      batcher.flushRemaining()
    }
    expect(batches).toHaveLength(total)
    expect(floodCount()).toBe(0)
  })

  test('sends nothing after stop', () => {
    const { batches, batcher } = setup()
    batcher.push('a\n')
    batcher.stop()
    batcher.flushRemaining()
    expect(batches).toHaveLength(0)
  })
})
