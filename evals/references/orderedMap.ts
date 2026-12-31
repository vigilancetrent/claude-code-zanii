import type { Reference } from './types'

export const orderedMapReference: Reference = {
  files: {
    'src/orderedMap.js': `function requireCount(name, value) {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(name + ' must be a whole number of at least 1')
}

export async function* orderedMap(source, worker, { concurrency, buffer = concurrency }) {
  requireCount('concurrency', concurrency)
  requireCount('buffer', buffer)
  const iterator = (source[Symbol.asyncIterator] ?? source[Symbol.iterator]).call(source)
  const controller = new AbortController()
  const slots = []
  const running = new Set()
  let started = 0
  let sourceEnded = false
  let stopped = false
  let pull = null
  let wake = () => {}

  function start(item) {
    const index = started++
    const slot = (async () => worker(item, index, controller.signal))().then(
      value => ({ ok: true, value }),
      error => {
        stopped = true
        return { ok: false, error }
      },
    )
    slots.push(slot)
    running.add(slot)
    slot.then(() => {
      running.delete(slot)
      fill()
    })
  }

  async function takeOne() {
    try {
      const step = await iterator.next()
      if (step.done) sourceEnded = true
      else if (!stopped) start(step.value)
    } catch (error) {
      sourceEnded = true
      slots.push(Promise.resolve({ ok: false, error }))
    }
    pull = null
    wake()
    fill()
  }

  function fill() {
    const hasRoom = slots.length < buffer && running.size < concurrency
    if (!pull && !sourceEnded && !stopped && hasRoom) pull = takeOne()
  }

  try {
    fill()
    for (;;) {
      while (slots.length === 0) {
        if (sourceEnded) return
        await new Promise(resolve => {
          wake = resolve
        })
      }
      const outcome = await slots[0]
      slots.shift()
      if (!outcome.ok) throw outcome.error
      fill()
      yield outcome.value
    }
  } finally {
    stopped = true
    controller.abort()
    await pull
    if (!sourceEnded) await iterator.return?.()
    await Promise.all(running)
  }
}
`,
  },
  wrong: [
    {
      name: 'goes on taking items after a worker has failed',
      edits: [
        {
          file: 'src/orderedMap.js',
          find: '        stopped = true\n        return',
          put: '        return',
        },
      ],
    },
    {
      name: 'does not wait for running workers at the end',
      edits: [
        {
          file: 'src/orderedMap.js',
          find: '    await Promise.all(running)\n',
          put: '',
        },
      ],
    },
  ],
}
