import { setTimeout as sleep } from 'node:timers/promises'
import { createSignal } from './signal.js'

export const TRANSCRIPT_WRITE_RETRY_DELAYS_MS: readonly number[] = [
  200, 1000, 3000,
]
export const MAX_QUEUED_TRANSCRIPT_ENTRIES = 100_000

export type TranscriptLoss = {
  filePath: string
  lostEntryCount: number
  reason: string
}

export type TranscriptWriteQueueOptions<Entry> = {
  write: (filePath: string, data: string) => Promise<void>
  serialize: (entry: Entry) => string
  onLoss: (loss: TranscriptLoss) => void
  flushIntervalMs: number
  maxChunkBytes: number
  retryDelaysMs?: readonly number[]
  maxQueuedEntries?: number
}

type QueuedEntry<Entry> = {
  entry: Entry
  settle: (written: boolean) => void
}

export const transcriptNotSavedSignal = createSignal<[message: string]>()

export function transcriptNotSavedMessage(loss: TranscriptLoss): string {
  return `This session is not being saved. The transcript file could not be written (${loss.reason}). Free disk space or check the folder ${loss.filePath}. Messages from now on may be missing when you resume.`
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class TranscriptWriteQueue<Entry> {
  flushIntervalMs: number
  private readonly options: TranscriptWriteQueueOptions<Entry>
  private readonly retryDelaysMs: readonly number[]
  private readonly maxQueuedEntries: number
  private queues = new Map<string, QueuedEntry<Entry>[]>()
  private failedAttempts = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private drainChain: Promise<void> = Promise.resolve()
  private retryDelayMs = 0

  constructor(options: TranscriptWriteQueueOptions<Entry>) {
    this.options = options
    this.flushIntervalMs = options.flushIntervalMs
    this.retryDelaysMs =
      options.retryDelaysMs ?? TRANSCRIPT_WRITE_RETRY_DELAYS_MS
    this.maxQueuedEntries =
      options.maxQueuedEntries ?? MAX_QUEUED_TRANSCRIPT_ENTRIES
  }

  enqueue(filePath: string, entry: Entry): Promise<boolean> {
    const queue = this.queues.get(filePath) ?? []
    this.queues.set(filePath, queue)
    if (queue.length >= this.maxQueuedEntries) {
      this.reportLoss({
        filePath,
        lostEntryCount: 1,
        reason: `more than ${this.maxQueuedEntries} entries are waiting to be written`,
      })
      return Promise.resolve(false)
    }
    return new Promise<boolean>(settle => {
      queue.push({ entry, settle })
      this.schedule(this.flushIntervalMs)
    })
  }

  async flush(): Promise<void> {
    this.cancelTimer()
    await this.drain()
    while (this.failedAttempts.size > 0) {
      this.cancelTimer()
      await sleep(this.retryDelayMs)
      await this.drain()
    }
  }

  reset(): void {
    this.cancelTimer()
    this.queues = new Map()
    this.failedAttempts = new Map()
    this.drainChain = Promise.resolve()
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(delayMs: number): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.drain()
    }, delayMs)
  }

  private drain(): Promise<void> {
    this.drainChain = this.drainChain.then(() => this.drainOnce())
    return this.drainChain
  }

  private async drainOnce(): Promise<void> {
    let nextDelayMs = this.flushIntervalMs
    for (const [filePath, queue] of this.queues) {
      const failure = await this.writeQueued(filePath, queue)
      if (failure === undefined) {
        this.failedAttempts.delete(filePath)
        continue
      }
      const retryDelayMs = this.recordFailure(filePath, queue, failure)
      nextDelayMs = Math.max(nextDelayMs, retryDelayMs ?? 0)
    }
    for (const [filePath, queue] of this.queues) {
      if (queue.length === 0) this.queues.delete(filePath)
    }
    this.retryDelayMs = nextDelayMs
    if (this.queues.size > 0) this.schedule(nextDelayMs)
  }

  private async writeQueued(
    filePath: string,
    queue: QueuedEntry<Entry>[],
  ): Promise<{ reason: string } | undefined> {
    while (queue.length > 0) {
      try {
        const chunk = this.buildChunk(queue)
        await this.options.write(filePath, chunk.content)
        for (const written of queue.splice(0, chunk.entryCount)) {
          written.settle(true)
        }
      } catch (error) {
        return { reason: describeError(error) }
      }
    }
    return undefined
  }

  private buildChunk(queue: QueuedEntry<Entry>[]): {
    content: string
    entryCount: number
  } {
    let content = ''
    let entryCount = 0
    for (const { entry } of queue) {
      const line = `${this.options.serialize(entry)}\n`
      const chunkIsFull =
        entryCount > 0 &&
        content.length + line.length >= this.options.maxChunkBytes
      if (chunkIsFull) break
      content += line
      entryCount++
    }
    return { content, entryCount }
  }

  private recordFailure(
    filePath: string,
    queue: QueuedEntry<Entry>[],
    failure: { reason: string },
  ): number | undefined {
    const attempts = (this.failedAttempts.get(filePath) ?? 0) + 1
    if (attempts <= this.retryDelaysMs.length) {
      this.failedAttempts.set(filePath, attempts)
      return this.retryDelaysMs[attempts - 1]
    }
    this.failedAttempts.delete(filePath)
    const lost = queue.splice(0)
    for (const entry of lost) entry.settle(false)
    this.reportLoss({
      filePath,
      lostEntryCount: lost.length,
      reason: failure.reason,
    })
    return undefined
  }

  private reportLoss(loss: TranscriptLoss): void {
    try {
      this.options.onLoss(loss)
    } catch {
      return
    }
  }
}
