import type { Reference } from './types'

export const transferLocksReference: Reference = {
  files: {
    'src/accountQueue.js': `export function createAccountQueue() {
  const tails = new Map()

  function run(ids, work) {
    const before = Promise.all(ids.map(id => tails.get(id)))
    const result = before.then(work)
    const tail = result.then(
      () => {},
      () => {},
    )
    for (const id of ids) tails.set(id, tail)
    const cleanUp = () => {
      for (const id of ids) if (tails.get(id) === tail) tails.delete(id)
    }
    return result.finally(cleanUp)
  }

  return { run, size: () => tails.size }
}
`,
    'src/bank.js': `import { createAccountQueue } from './accountQueue.js'

export function createBank(store) {
  let count = 0
  const keys = new Map()
  const queue = createAccountQueue()

  async function need(id) {
    const account = await store.load(id)
    if (!account) throw new Error('No account: ' + id)
    return account
  }

  async function saveBoth(before, after) {
    for (const [index, account] of after.entries()) {
      try {
        await store.save(account)
      } catch (error) {
        for (const old of before.slice(0, index + 1)) await store.save(old).catch(() => {})
        throw error
      }
    }
  }

  async function move({ from, to, cents }) {
    const source = await need(from)
    const target = await need(to)
    if (source.cents < cents) throw new Error('Insufficient funds: ' + from)
    await saveBoth(
      [source, target],
      [
        { ...source, cents: source.cents - cents },
        { ...target, cents: target.cents + cents },
      ],
    )
    return { id: 't' + ++count, from, to, cents }
  }

  async function transfer({ key, from, to, cents }) {
    const first = keys.get(key)
    if (first) {
      if (first.from !== from || first.to !== to || first.cents !== cents) throw new Error('Key reused: ' + key)
      return { ...(await first.result) }
    }
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Bad amount')
    if (from === to) throw new Error('Same account')
    const result = queue.run([from, to], () => move({ from, to, cents }))
    if (key === undefined) return result
    keys.set(key, { from, to, cents, result })
    result.catch(() => keys.delete(key))
    return { ...(await result) }
  }

  async function balance(id) {
    return queue.run([id], async () => (await need(id)).cents)
  }

  return { transfer, balance, busyAccounts: queue.size }
}
`,
  },
  wrong: [
    {
      name: 'takes the locks one after the other in sorted order, which breaks the call order of chains',
      edits: [
        {
          file: 'src/accountQueue.js',
          find: '  function run(ids, work) {',
          put: `  async function run(ids, work) {
    const [first, ...rest] = [...ids].sort()
    return runOne(first, rest.length ? () => run(rest, work) : work)
  }

  function runOne(id, work) {
    const ids = [id]`,
        },
      ],
    },
    {
      name: 'does not put the first account back when the second save fails',
      edits: [
        {
          file: 'src/bank.js',
          find: '        for (const old of before.slice(0, index + 1)) await store.save(old).catch(() => {})\n',
          put: '',
        },
      ],
    },
  ],
}
