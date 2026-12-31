import type { Reference } from './types'

export const autosaveReference: Reference = {
  files: {
    'src/autosave.js': `const MAX_RETRY_FACTOR = 8
const isEmpty = fields => Object.keys(fields).length === 0

export function createAutosave({ save, version, delayMs, maxWaitMs, retryMs, onRemote, timers }) {
  let waiting = {}
  let sending = null
  let running = null
  let timer = null
  let firstEditAt = null
  let lastEditAt = null
  let failures = 0
  let retryAt = 0
  let editCount = 0
  let savedCount = 0

  const unsaved = () => ({ ...sending, ...waiting })

  function stopTimer() {
    if (timer !== null) timers.clearTimeout(timer)
    timer = null
  }

  function schedule() {
    stopTimer()
    if (running || isEmpty(waiting)) return
    const due = failures ? retryAt : Math.min(lastEditAt + delayMs, firstEditAt + maxWaitMs)
    timer = timers.setTimeout(start, Math.max(0, due - timers.now()))
  }

  function acceptConflict(conflict) {
    version = conflict.version
    const mine = unsaved()
    const remote = Object.fromEntries(Object.entries(conflict.fields).filter(([name]) => !Object.hasOwn(mine, name)))
    if (!isEmpty(remote)) onRemote?.(remote)
  }

  async function send() {
    for (;;) {
      try {
        return await save({ ...sending }, version)
      } catch (error) {
        if (!error?.conflict) throw error
        acceptConflict(error.conflict)
      }
    }
  }

  async function saveWaiting() {
    const upTo = editCount
    try {
      version = await send()
      savedCount = upTo
      failures = 0
    } catch (error) {
      waiting = { ...sending, ...waiting }
      retryAt = timers.now() + retryMs * Math.min(2 ** failures, MAX_RETRY_FACTOR)
      failures++
      throw error
    } finally {
      sending = null
      running = null
      schedule()
    }
  }

  function start() {
    stopTimer()
    sending = waiting
    waiting = {}
    firstEditAt = null
    running = saveWaiting()
    running.catch(() => {})
    return running
  }

  function edit(fields) {
    if (isEmpty(fields)) return
    Object.assign(waiting, fields)
    editCount++
    lastEditAt = timers.now()
    firstEditAt ??= lastEditAt
    schedule()
  }

  async function flush() {
    const target = editCount
    while (savedCount < target) await (running ?? start())
  }

  function status() {
    if (running) return 'saving'
    if (failures) return 'error'
    return isEmpty(waiting) ? 'saved' : 'waiting'
  }

  return { edit, flush, unsaved, status }
}
`,
  },
  wrong: [
    {
      name: 'an edit starts its own timer while a retry is waiting',
      edits: [
        {
          file: 'src/autosave.js',
          find: 'const due = failures ? retryAt : Math.min(lastEditAt + delayMs, firstEditAt + maxWaitMs)',
          put: 'const due = Math.min(failures ? retryAt : Infinity, lastEditAt + delayMs, firstEditAt + maxWaitMs)',
        },
      ],
    },
    {
      name: 'a failed save writes its old values over newer edits',
      edits: [
        {
          file: 'src/autosave.js',
          find: 'waiting = { ...sending, ...waiting }',
          put: 'waiting = { ...waiting, ...sending }',
        },
      ],
    },
  ],
}
