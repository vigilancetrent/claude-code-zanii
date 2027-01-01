export const MONITOR_BATCH_WINDOW_MS = 200
export const MONITOR_MIN_EVENT_GAP_MS = 1_000
export const MONITOR_MAX_LINE_CHARS = 2_000
export const MONITOR_MAX_LINES_PER_EVENT = 40
export const MONITOR_RATE_WINDOW_MS = 60_000
export const MONITOR_MAX_EVENTS_PER_WINDOW = 30

export type MonitorEventBatch = {
  lines: string[]
  droppedLineCount: number
}

export type MonitorEventBatcherOptions = {
  onBatch: (batch: MonitorEventBatch) => void
  onFlood: () => void
  now?: () => number
}

export type MonitorEventBatcher = {
  push: (chunk: string) => void
  flushRemaining: () => void
  stop: () => void
  eventCount: () => number
}

function capLine(line: string): string {
  if (line.length <= MONITOR_MAX_LINE_CHARS) return line
  return `${line.slice(0, MONITOR_MAX_LINE_CHARS)} [line cut]`
}

export function createMonitorEventBatcher(
  options: MonitorEventBatcherOptions,
): MonitorEventBatcher {
  const now = options.now ?? Date.now
  let partialLine = ''
  let pendingLines: string[] = []
  let droppedLineCount = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let deliveredCount = 0
  let recentEventTimes: number[] = []
  let lastEventTime = Number.NEGATIVE_INFINITY

  function addLine(rawLine: string): void {
    const line = rawLine.trimEnd()
    if (line === '') return
    if (pendingLines.length >= MONITOR_MAX_LINES_PER_EVENT) {
      droppedLineCount++
      return
    }
    pendingLines.push(capLine(line))
  }

  function clearTimer(): void {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }

  function emit(): void {
    clearTimer()
    if (stopped || pendingLines.length === 0) return
    const currentTime = now()
    recentEventTimes = recentEventTimes.filter(
      time => currentTime - time < MONITOR_RATE_WINDOW_MS,
    )
    if (recentEventTimes.length >= MONITOR_MAX_EVENTS_PER_WINDOW) {
      stopped = true
      options.onFlood()
      return
    }
    recentEventTimes.push(currentTime)
    lastEventTime = currentTime
    deliveredCount++
    const batch = { lines: pendingLines, droppedLineCount }
    pendingLines = []
    droppedLineCount = 0
    options.onBatch(batch)
  }

  return {
    push(chunk) {
      if (stopped) return
      const pieces = (partialLine + chunk).split('\n')
      partialLine = (pieces.pop() ?? '').slice(0, MONITOR_MAX_LINE_CHARS + 1)
      for (const piece of pieces) addLine(piece)
      if (pendingLines.length === 0 || timer !== undefined) return
      const waitForGap = lastEventTime + MONITOR_MIN_EVENT_GAP_MS - now()
      timer = setTimeout(emit, Math.max(MONITOR_BATCH_WINDOW_MS, waitForGap))
      timer.unref?.()
    },
    flushRemaining() {
      addLine(partialLine)
      partialLine = ''
      emit()
    },
    stop() {
      stopped = true
      clearTimer()
    },
    eventCount: () => deliveredCount,
  }
}
