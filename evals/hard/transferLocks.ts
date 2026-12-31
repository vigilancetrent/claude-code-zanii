import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const transferLocks: EvalTask = {
  id: 'hard-transfer-locks',
  runtime: 'node',
  prompt:
    'createBank(store) in src/bank.js moves money between accounts. It works for one call at a time and loses money when calls overlap. store.load(id) resolves to an account { id, cents } or null, store.save(account) resolves when it is stored, both take time and both can reject. This process is the only one that writes. Make it follow these rules. (1) transfer({ key, from, to, cents }) resolves to { id, from, to, cents } where id is "t1", "t2" and so on in the order in which the transfers succeed. (2) Transfers that share an account take effect in the order of the calls, also in chains: with calls a to b, then b to c, then c to d, each sees the result of the one before. (3) Transfers that share no account, directly or through waiting transfers between them, never wait for each other. (4) Checks, in this order, each rejecting with an Error and this message: cents is not a positive safe integer "Bad amount"; from equals to "Same account"; an account does not exist "No account: <id>" (from first); not enough money "Insufficient funds: <from>". (5) key is a string and optional. A second call with a key that is running or has succeeded changes nothing and gives the same result as the first. If from, to or cents differ from the first call it rejects with "Key reused: <key>". A key whose transfer failed is free again. (6) If a save fails, both accounts are put back as they were, if necessary with another save, and transfer rejects with the error of the failed save. If putting back fails too, the original error is still the one reported. (7) A failed transfer never blocks later ones. (8) balance(id) resolves to the cents of the account after all transfers with this account that were called before it, or rejects with "No account: <id>". (9) busyAccounts() returns synchronously how many accounts have a running or waiting operation. It is 0 when all calls have ended, so nothing may pile up per account.',
  files: {
    ...MODULE_PACKAGE,
    'src/bank.js': `export function createBank(store) {
  let count = 0
  const done = new Map()

  async function need(id) {
    const account = await store.load(id)
    if (!account) throw new Error('No account: ' + id)
    return account
  }

  async function transfer({ key, from, to, cents }) {
    if (key && done.has(key)) return done.get(key)
    if (!(cents > 0)) throw new Error('Bad amount')
    if (from === to) throw new Error('Same account')
    const source = await need(from)
    const target = await need(to)
    if (source.cents < cents) throw new Error('Insufficient funds: ' + from)
    source.cents -= cents
    target.cents += cents
    await store.save(source)
    await store.save(target)
    const result = { id: 't' + ++count, from, to, cents }
    if (key) done.set(key, result)
    return result
  }

  async function balance(id) {
    return (await need(id)).cents
  }

  return { transfer, balance, busyAccounts: () => 0 }
}
`,
    'src/memoryStore.js': `export function createMemoryStore(balances, delay = async () => {}) {
  const rows = new Map(Object.entries(balances))
  return {
    async load(id) {
      await delay('load', id)
      return rows.has(id) ? { id, cents: rows.get(id) } : null
    },
    async save(account) {
      const { id, cents } = account
      await delay('save', id)
      rows.set(id, cents)
    },
    total: () => [...rows.values()].reduce((sum, cents) => sum + cents, 0),
  }
}
`,
    'test/bank.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBank } from '../src/bank.js'
import { createMemoryStore } from '../src/memoryStore.js'

test('moves money', async () => {
  const bank = createBank(createMemoryStore({ a: 100, b: 0 }))
  assert.deepEqual(await bank.transfer({ from: 'a', to: 'b', cents: 30 }), { id: 't1', from: 'a', to: 'b', cents: 30 })
  assert.equal(await bank.balance('a'), 70)
  await assert.rejects(bank.transfer({ from: 'a', to: 'b', cents: 71 }), /Insufficient funds: a/)
})
`,
  },
  check: `import { createBank } from './src/bank.js'
const guard = setTimeout(() => { console.error('Error: a call never ended'); process.exit(1) }, 30000)
const tick = () => new Promise(resolve => setImmediate(resolve)); const settle = async () => { for (let i = 0; i < 50; i++) await tick() }
function makeStore(balances, delay = async () => {}) {
  const rows = new Map(Object.entries(balances))
  return { rows, async load(id) { await delay('load', id); return rows.has(id) ? { id, cents: rows.get(id) } : null }, async save({ id, cents }) { await delay('save', id, cents); rows.set(id, cents) } }
}
const fails = (promise, text) => assert.rejects(promise, error => { assert.equal(error.message, text); return true })
let seed = 5; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
{ const store = makeStore({ a: 500, b: 500, c: 500, d: 500 }, async () => { for (let i = random(4); i > 0; i--) await tick() }); const bank = createBank(store); const names = 'abcd'
  const calls = Array.from({ length: 250 }, () => { const from = random(4); return bank.transfer({ from: names[from], to: names[(from + 1 + random(3)) % 4], cents: 1 + random(300) }).then(result => result.id, error => { assert.match(error.message, /^Insufficient funds/); return null }) })
  const ids = (await Promise.all(calls)).filter(Boolean); assert.equal([...store.rows.values()].reduce((x, y) => x + y, 0), 2000); assert.ok([...store.rows.values()].every(cents => cents >= 0)); assert.equal(new Set(ids).size, ids.length); assert.ok(ids.includes('t' + ids.length)); assert.equal(bank.busyAccounts(), 0) }
{ const store = makeStore({ a: 100, b: 0, c: 0, d: 0 }, async (kind, id) => { for (let i = id === 'a' ? 6 : 0; i > 0; i--) await tick() }); const bank = createBank(store)
  const chain = [bank.transfer({ from: 'a', to: 'b', cents: 100 }), bank.transfer({ from: 'b', to: 'c', cents: 100 }), bank.transfer({ from: 'c', to: 'd', cents: 100 }), bank.balance('d'), bank.balance('a')]
  assert.ok(bank.busyAccounts() === 4, 'busy accounts'); const [one, two, three, d, a] = await Promise.all(chain); assert.deepEqual([one.id, two.id, three.id, d, a], ['t1', 't2', 't3', 100, 0]); assert.equal(bank.busyAccounts(), 0) }
{ let open; const gate = new Promise(resolve => { open = resolve }); const store = makeStore({ a: 100, b: 100, c: 100, d: 100, e: 100 }, async (kind, id) => { if (id === 'a') await gate }); const bank = createBank(store)
  const first = bank.transfer({ from: 'a', to: 'b', cents: 10 }); let waited = false; const second = bank.transfer({ from: 'b', to: 'c', cents: 105 }).then(() => { waited = true }); const third = bank.transfer({ from: 'c', to: 'a', cents: 200 }); assert.deepEqual(await bank.transfer({ from: 'd', to: 'e', cents: 5 }), { id: 't1', from: 'd', to: 'e', cents: 5 }, 'others do not wait'); await settle(); assert.equal(waited, false); assert.equal(bank.busyAccounts(), 3); open(); await Promise.all([first, second, third]); assert.deepEqual([...store.rows.values()], [290, 5, 5, 95, 105]) }
{ const store = makeStore({ a: 100, b: 100 }); const bank = createBank(store); for (const cents of [0, -5, 1.5, NaN, Infinity, 2 ** 53, '5', undefined]) await fails(bank.transfer({ from: 'x', to: 'x', cents }), 'Bad amount')
  await fails(bank.transfer({ from: 'x', to: 'x', cents: 1 }), 'Same account'); await fails(bank.transfer({ from: 'x', to: 'y', cents: 1 }), 'No account: x'); await fails(bank.transfer({ from: 'a', to: 'y', cents: 1000 }), 'No account: y'); await fails(bank.transfer({ from: 'a', to: 'b', cents: 101 }), 'Insufficient funds: a'); await fails(bank.balance('q'), 'No account: q'); assert.equal(bank.busyAccounts(), 0); assert.equal((await bank.transfer({ from: 'a', to: 'b', cents: 100 })).id, 't1') }
{ const store = makeStore({ a: 100, b: 100 }); const bank = createBank(store); const order = { key: 'k', from: 'a', to: 'b', cents: 60 }
  const [one, two, bad] = await Promise.all([bank.transfer(order), bank.transfer({ ...order }), bank.transfer({ ...order, cents: 61 }).catch(error => error.message)]); assert.deepEqual(one, two); assert.equal(bad, 'Key reused: k'); assert.equal(await bank.balance('a'), 40); assert.deepEqual(await bank.transfer(order), one); await fails(bank.transfer({ ...order, to: 'c' }), 'Key reused: k'); await fails(bank.transfer({ ...order, from: 'b', to: 'a' }), 'Key reused: k'); await fails(bank.transfer({ ...order, key: 'k2' }), 'Insufficient funds: a'); await bank.transfer({ from: 'b', to: 'a', cents: 60 }); assert.equal((await bank.transfer({ ...order, key: 'k2', cents: 50 })).id, 't3'); assert.equal((await bank.transfer({ key: 'constructor', from: 'a', to: 'b', cents: 1 })).id, 't4'); assert.equal((await bank.transfer({ key: '', from: 'a', to: 'b', cents: 1 })).id, 't5'); assert.equal((await bank.transfer({ key: '', from: 'a', to: 'b', cents: 1 })).id, 't5', 'an empty key is a key') }
for (const broken of [1, 2]) { let saves = 0; const store = makeStore({ a: 100, b: 100 }, async kind => { if (kind === 'save' && ++saves === broken) throw new Error('disk') }); const bank = createBank(store); const result = await Promise.all([bank.transfer({ key: 'r', from: 'a', to: 'b', cents: 70 }).catch(error => error.message), bank.transfer({ from: 'a', to: 'b', cents: 80 })]); assert.equal(result[0], 'disk'); assert.equal(result[1].id, 't1'); assert.deepEqual([...store.rows.values()], [20, 180]); assert.equal((await bank.transfer({ key: 'r', from: 'b', to: 'a', cents: 1 })).id, 't2') }
{ let saves = 0; const store = makeStore({ a: 100, b: 100 }, async kind => { if (kind === 'save' && ++saves >= 2 && saves <= 6) throw new Error('disk ' + saves) }); await fails(createBank(store).transfer({ from: 'a', to: 'b', cents: 70 }), 'disk 2') }
{ const store = makeStore({ a: 100, b: 100 }, async (kind, id) => { if (id === 'a') throw new Error('load') }); const bank = createBank(store); await fails(bank.transfer({ from: 'a', to: 'b', cents: 1 }), 'load'); assert.equal(await bank.balance('b'), 100); assert.equal(bank.busyAccounts(), 0) }
clearTimeout(guard)`,
}
