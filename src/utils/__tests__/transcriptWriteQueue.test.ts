import { describe, expect, test } from 'bun:test'
import {
  type TranscriptLoss,
  TranscriptWriteQueue,
  transcriptNotSavedMessage,
} from '../transcriptWriteQueue.js'

type Harness = {
  queue: TranscriptWriteQueue<string>
  written: string[]
  losses: TranscriptLoss[]
  failNextWrites: (count: number) => void
  writeAttempts: () => number
}

function createHarness(
  overrides: { retryDelaysMs?: number[]; maxQueuedEntries?: number } = {},
): Harness {
  const written: string[] = []
  const losses: TranscriptLoss[] = []
  let failuresLeft = 0
  let attempts = 0
  const queue = new TranscriptWriteQueue<string>({
    write: async (_filePath, data) => {
      attempts++
      if (failuresLeft > 0) {
        failuresLeft--
        throw new Error('ENOSPC: no space left on device')
      }
      written.push(data)
    },
    serialize: entry => entry,
    onLoss: loss => losses.push(loss),
    flushIntervalMs: 1,
    maxChunkBytes: 1024,
    retryDelaysMs: overrides.retryDelaysMs ?? [1, 1],
    maxQueuedEntries: overrides.maxQueuedEntries,
  })
  return {
    queue,
    written,
    losses,
    failNextWrites: count => {
      failuresLeft = count
    },
    writeAttempts: () => attempts,
  }
}

describe('TranscriptWriteQueue', () => {
  test('writes queued entries in order and reports them written', async () => {
    const { queue, written, losses } = createHarness()
    const results = await Promise.all([
      queue.enqueue('a.jsonl', 'one'),
      queue.enqueue('a.jsonl', 'two'),
    ])
    expect(results).toEqual([true, true])
    expect(written.join('')).toBe('one\ntwo\n')
    expect(losses).toEqual([])
  })

  test('keeps the batch after a failed write and writes it on retry', async () => {
    const harness = createHarness()
    harness.failNextWrites(2)
    const results = await Promise.all([
      harness.queue.enqueue('a.jsonl', 'one'),
      harness.queue.enqueue('a.jsonl', 'two'),
    ])
    expect(results).toEqual([true, true])
    expect(harness.written.join('')).toBe('one\ntwo\n')
    expect(harness.writeAttempts()).toBe(3)
    expect(harness.losses).toEqual([])
  })

  test('releases callers with a failure once retries run out', async () => {
    const harness = createHarness()
    harness.failNextWrites(Number.POSITIVE_INFINITY)
    const results = await Promise.all([
      harness.queue.enqueue('a.jsonl', 'one'),
      harness.queue.enqueue('a.jsonl', 'two'),
    ])
    expect(results).toEqual([false, false])
    expect(harness.written).toEqual([])
    expect(harness.writeAttempts()).toBe(3)
    expect(harness.losses).toEqual([
      {
        filePath: 'a.jsonl',
        lostEntryCount: 2,
        reason: 'ENOSPC: no space left on device',
      },
    ])
  })

  test('writes again after the writer recovers', async () => {
    const harness = createHarness()
    harness.failNextWrites(3)
    expect(await harness.queue.enqueue('a.jsonl', 'lost')).toBe(false)
    expect(await harness.queue.enqueue('a.jsonl', 'kept')).toBe(true)
    expect(harness.written).toEqual(['kept\n'])
  })

  test('flush waits for the retries before it returns', async () => {
    const harness = createHarness()
    harness.failNextWrites(2)
    void harness.queue.enqueue('a.jsonl', 'one')
    await harness.queue.flush()
    expect(harness.written).toEqual(['one\n'])
  })

  test('flush does not throw when the writer fails', async () => {
    const harness = createHarness({ retryDelaysMs: [] })
    harness.failNextWrites(1)
    const pending = harness.queue.enqueue('a.jsonl', 'one')
    await harness.queue.flush()
    expect(await pending).toBe(false)
    expect(harness.losses).toHaveLength(1)
  })

  test('an entry refused by a full queue is reported as not written', async () => {
    const harness = createHarness({ maxQueuedEntries: 1 })
    const first = harness.queue.enqueue('a.jsonl', 'one')
    const refused = await harness.queue.enqueue('a.jsonl', 'two')
    expect(refused).toBe(false)
    expect(harness.losses).toHaveLength(1)
    expect(harness.losses[0]?.lostEntryCount).toBe(1)
    expect(await first).toBe(true)
    expect(harness.written).toEqual(['one\n'])
  })

  test('splits a large batch into chunks without losing entries', async () => {
    const { queue, written } = createHarness()
    const entries = Array.from({ length: 10 }, (_, index) =>
      `${index}`.padEnd(300, 'x'),
    )
    const results = await Promise.all(
      entries.map(entry => queue.enqueue('a.jsonl', entry)),
    )
    expect(results.every(Boolean)).toBe(true)
    expect(written.length).toBeGreaterThan(1)
    expect(written.join('')).toBe(entries.map(entry => `${entry}\n`).join(''))
  })

  test('a failing file does not block another file', async () => {
    const written: string[] = []
    const queue = new TranscriptWriteQueue<string>({
      write: async (filePath, data) => {
        if (filePath === 'bad.jsonl') throw new Error('share lost')
        written.push(data)
      },
      serialize: entry => entry,
      onLoss: () => {},
      flushIntervalMs: 1,
      maxChunkBytes: 1024,
      retryDelaysMs: [1],
    })
    const results = await Promise.all([
      queue.enqueue('bad.jsonl', 'one'),
      queue.enqueue('good.jsonl', 'two'),
    ])
    expect(results).toEqual([false, true])
    expect(written).toEqual(['two\n'])
  })
})

describe('transcriptNotSavedMessage', () => {
  test('names the file and the reason', () => {
    const message = transcriptNotSavedMessage({
      filePath: '/tmp/s.jsonl',
      lostEntryCount: 4,
      reason: 'ENOSPC',
    })
    expect(message).toContain('not being saved')
    expect(message).toContain('/tmp/s.jsonl')
    expect(message).toContain('ENOSPC')
  })
})
