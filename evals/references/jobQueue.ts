import type { Reference } from './types'

export const jobQueueReference: Reference = {
  files: {
    'src/queue.ts': `type Job<T> = {
  id: string
  run: (signal: AbortSignal) => Promise<T>
  priority?: number
  after?: string[]
  timeoutMs?: number
}
type State = 'waiting' | 'running' | 'done' | 'failed'
type Entry = {
  id: string
  order: number
  priority: number
  after: string[]
  timeoutMs?: number
  state: State
  controller: AbortController
  run: (signal: AbortSignal) => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer?: ReturnType<typeof setTimeout>
}

export class JobQueue {
  private readonly entries = new Map<string, Entry>()
  private idleCallbacks: (() => void)[] = []
  private running = 0
  private isPlanned = false

  constructor(private readonly options: { concurrency: number; now?: () => number }) {}

  add<T>(job: Job<T>): Promise<T> {
    if (this.entries.has(job.id)) throw new Error('Duplicate job: ' + job.id)
    const result = new Promise<unknown>((resolve, reject) => {
      this.entries.set(job.id, {
        id: job.id,
        order: this.entries.size,
        priority: job.priority ?? 0,
        after: job.after ?? [],
        timeoutMs: job.timeoutMs,
        state: 'waiting',
        controller: new AbortController(),
        run: job.run,
        resolve,
        reject,
      })
    })
    const cycle = this.cycleOf(job.id)
    for (const id of cycle) this.fail(this.entries.get(id)!, new Error('Dependency cycle: ' + job.id), false)
    for (const id of cycle) this.failDependents(id)
    this.failIfDependencyFailed(this.entries.get(job.id)!)
    this.plan()
    return result as Promise<T>
  }

  cancel(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry || (entry.state !== 'waiting' && entry.state !== 'running')) return false
    this.fail(entry, new Error('Cancelled: ' + id))
    return true
  }

  idle(): Promise<void> {
    return new Promise(resolve => {
      this.idleCallbacks.push(resolve)
      this.plan()
    })
  }

  private reaches(from: string, target: string, seen = new Set<string>()): boolean {
    return (this.entries.get(from)?.after ?? []).some(id => {
      if (id === target) return true
      if (seen.has(id)) return false
      seen.add(id)
      return this.reaches(id, target, seen)
    })
  }

  private cycleOf(id: string): string[] {
    if (!this.reaches(id, id)) return []
    return [...this.entries.keys()].filter(other => other === id || (this.reaches(id, other) && this.reaches(other, id)))
  }

  private failIfDependencyFailed(entry: Entry): void {
    const failed = entry.after.find(id => this.entries.get(id)?.state === 'failed')
    if (failed && entry.state === 'waiting') this.fail(entry, new Error('Dependency failed: ' + failed))
  }

  private failDependents(id: string): void {
    for (const entry of this.entries.values()) {
      if (entry.state === 'waiting' && entry.after.includes(id)) this.fail(entry, new Error('Dependency failed: ' + id))
    }
  }

  private finish(entry: Entry, state: State): void {
    clearTimeout(entry.timer)
    if (entry.state === 'running') this.running--
    entry.state = state
    this.plan()
  }

  private fail(entry: Entry, error: unknown, withDependents = true): void {
    if (entry.state !== 'waiting' && entry.state !== 'running') return
    this.finish(entry, 'failed')
    entry.reject(error)
    entry.controller.abort(error)
    if (withDependents) this.failDependents(entry.id)
  }

  private plan(): void {
    if (this.isPlanned) return
    this.isPlanned = true
    queueMicrotask(() => {
      this.isPlanned = false
      this.startReady()
    })
  }

  private startReady(): void {
    const ready = [...this.entries.values()]
      .filter(entry => entry.state === 'waiting' && entry.after.every(id => this.entries.get(id)?.state === 'done'))
      .sort((a, b) => b.priority - a.priority || a.order - b.order)
    for (const entry of ready.slice(0, Math.max(0, this.options.concurrency - this.running))) void this.start(entry)
    if (this.running > 0) return
    for (const resolve of this.idleCallbacks.splice(0)) resolve()
  }

  private async start(entry: Entry): Promise<void> {
    entry.state = 'running'
    this.running++
    if (entry.timeoutMs !== undefined) {
      entry.timer = setTimeout(() => this.fail(entry, new Error('Timeout: ' + entry.id)), entry.timeoutMs)
    }
    try {
      const value = await entry.run(entry.controller.signal)
      if (entry.state !== 'running') return
      this.finish(entry, 'done')
      entry.resolve(value)
    } catch (error) {
      this.fail(entry, error)
    }
  }
}
`,
  },
  wrong: [
    {
      name: 'ignores the priority',
      edits: [
        {
          file: 'src/queue.ts',
          find: 'b.priority - a.priority || a.order - b.order',
          put: 'a.order - b.order',
        },
      ],
    },
  ],
}
