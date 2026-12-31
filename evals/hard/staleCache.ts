import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE, unchangedFile } from './project'

const DATABASE = `const tables = { users: new Map(), teams: new Map() }
export const calls = { reads: 0, writes: 0 }
let delay = () => Promise.resolve()

export function setDelay(next) {
  delay = next
}

export async function readRow(table, key) {
  calls.reads++
  const row = tables[table].get(key)
  const copy = row === undefined ? null : structuredClone(row)
  await delay('read', table, key)
  return copy
}

export async function writeRow(table, key, row) {
  calls.writes++
  await delay('write', table, key)
  tables[table].set(key, structuredClone(row))
}

export async function deleteRow(table, key) {
  calls.writes++
  await delay('write', table, key)
  tables[table].delete(key)
}
`

export const staleCache: EvalTask = {
  id: 'hard-stale-cache',
  runtime: 'node',
  prompt:
    'Support reports old or wrong data in this account service: people keep a permission after it was taken away, a new account is "not found", and once a customer saw the name of a user from another organisation. Find every cause in src and fix it. These rules must hold afterwards. (1) A read that starts after a write has resolved shows that write, also when an older read of the same data was still running during the write. (2) What a caller does with a returned object never changes what others get. (3) Any two different pairs of organisation and id are different accounts, whatever characters they contain. (4) A failed database read is not remembered: the next call reads again. (5) The cache still does its work: reading unchanged data again, also data that does not exist, makes no database call, and reads of the same key that run at the same time share one database read. Changing one user must not cause new database reads for the others, except where a team change really affects them. src/db.js stands for the real database and must not be changed. Exported names and signatures stay the same.',
  files: {
    ...MODULE_PACKAGE,
    'src/db.js': DATABASE,
    'src/cache.js': `const entries = new Map()

export async function cached(key, load) {
  if (entries.has(key)) return entries.get(key)
  const pending = load()
  entries.set(key, pending)
  const value = await pending
  entries.set(key, value)
  return value
}

export function forget(key) {
  entries.delete(key)
}

export function clearCache() {
  entries.clear()
}
`,
    'src/keys.js': `export function userKey(org, id) {
  return org + id
}

export function teamKey(org, name) {
  return org + '-' + name
}
`,
    'src/users.js': `import { cached, forget } from './cache.js'
import { deleteRow, readRow, writeRow } from './db.js'
import { userKey } from './keys.js'

export async function getUser(org, id) {
  const key = userKey(org, id)
  return cached(key, () => readRow('users', key))
}

export async function createUser(org, id, details) {
  const user = { org, id, name: details.name, team: details.team ?? null, grants: details.grants ?? [] }
  await writeRow('users', userKey(org, id), user)
  return user
}

export async function updateUser(org, id, changes) {
  const user = await getUser(org, id)
  if (!user) throw new Error('No such user')
  forget(userKey(org, id))
  const next = Object.assign(user, changes)
  await writeRow('users', userKey(org, id), next)
  return next
}

export async function removeUser(org, id) {
  await deleteRow('users', userKey(org, id))
  forget(userKey(org, id))
}
`,
    'src/teams.js': `import { cached, forget } from './cache.js'
import { readRow, writeRow } from './db.js'
import { teamKey } from './keys.js'

export async function getTeam(org, name) {
  const key = teamKey(org, name)
  return cached(key, () => readRow('teams', key))
}

export async function saveTeam(org, name, grants) {
  const key = teamKey(org, name)
  await writeRow('teams', key, { org, name, grants })
  forget(key)
}
`,
    'src/permissions.js': `import { cached } from './cache.js'
import { userKey } from './keys.js'
import { getTeam } from './teams.js'
import { getUser } from './users.js'

export async function grantsOf(org, id) {
  return cached('grants:' + userKey(org, id), async () => {
    const user = await getUser(org, id)
    if (!user) return []
    const team = user.team ? await getTeam(org, user.team) : null
    const grants = user.grants
    for (const grant of team?.grants ?? []) if (!grants.includes(grant)) grants.push(grant)
    return grants.sort()
  })
}

export async function may(org, id, grant) {
  return (await grantsOf(org, id)).includes(grant)
}
`,
    'src/index.js': `export { clearCache } from './cache.js'
export { grantsOf, may } from './permissions.js'
export { getTeam, saveTeam } from './teams.js'
export { createUser, getUser, removeUser, updateUser } from './users.js'
`,
    'test/accounts.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createUser, getUser, may, saveTeam } from '../src/index.js'

test('a user gets the grants of the team', async () => {
  await saveTeam('acme', 'sales', ['quote'])
  await createUser('acme', 'ann', { name: 'Ann', team: 'sales', grants: ['login'] })
  assert.equal((await getUser('acme', 'ann')).name, 'Ann')
  assert.equal(await may('acme', 'ann', 'quote'), true)
  assert.equal(await may('acme', 'ann', 'refund'), false)
})
`,
  },
  check: String.raw`import { calls, setDelay } from './src/db.js'
import { clearCache, createUser, getTeam, getUser, grantsOf, may, removeUser, saveTeam, updateUser } from './src/index.js'
const readsOf = async work => { const before = calls.reads; await work(); return calls.reads - before }
assert.equal(await getUser('o', 'new'), null); assert.equal(await readsOf(() => getUser('o', 'new')), 0, 'missing rows are cached'); await createUser('o', 'new', { name: 'New' }); assert.equal((await getUser('o', 'new'))?.name, 'New')
await createUser('a', 'b1', { name: 'One' }); await createUser('ab', '1', { name: 'Two' }); await createUser('a:b', 'c', { name: 'P' }); await createUser('a', 'b:c', { name: 'Q' }); await createUser('a-b', 'c', { name: 'R' }); await createUser('a', 'b-c', { name: 'S' }); await createUser('a/b', 'c', { name: 'T' }); await createUser('a', 'b/c', { name: 'U' }); await createUser('a","b', 'c', { name: 'V' }); await createUser('a', 'b","c', { name: 'W' }); await createUser('a|b', 'c', { name: 'X' }); await createUser('a', 'b|c', { name: 'Y' }); await createUser('a%3Ab', 'c', { name: 'Z' }); await createUser('a\u0000b', 'c', { name: 'N' }); await createUser('a', 'b\u0000c', { name: 'M' })
clearCache()
for (const [org, id, name] of [['a', 'b1', 'One'], ['ab', '1', 'Two'], ['a:b', 'c', 'P'], ['a', 'b:c', 'Q'], ['a-b', 'c', 'R'], ['a', 'b-c', 'S'], ['a/b', 'c', 'T'], ['a', 'b/c', 'U'], ['a","b', 'c', 'V'], ['a', 'b","c', 'W'], ['a|b', 'c', 'X'], ['a', 'b|c', 'Y'], ['a%3Ab', 'c', 'Z'], ['a\u0000b', 'c', 'N'], ['a', 'b\u0000c', 'M']]) assert.equal((await getUser(org, id))?.name, name, JSON.stringify([org, id]))
await saveTeam('x-y', 'z', ['one']); await saveTeam('x', 'y-z', ['two']); assert.deepEqual((await getTeam('x-y', 'z')).grants, ['one'])
await saveTeam('o', 't', ['read', 'write']); await createUser('o', 'u', { name: 'U', team: 't', grants: ['z', 'login'] }); await createUser('o', 'other', { name: 'O', team: 't' }); await createUser('o', 'grants', { name: 'G' }); await createUser('o', 'v', { name: 'V', grants: ['v'] })
assert.deepEqual(await grantsOf('o', 'u'), ['login', 'read', 'write', 'z']); assert.deepEqual((await getUser('o', 'u')).grants, ['z', 'login'], 'grants are not mixed into the user')
const stolen = await getUser('o', 'u'); stolen.name = 'changed'; stolen.grants.push('admin'); assert.equal((await getUser('o', 'u')).name, 'U'); assert.equal(await may('o', 'u', 'admin'), false)
;(await grantsOf('o', 'u')).push('admin'); assert.equal(await may('o', 'u', 'admin'), false); (await getTeam('o', 't')).grants.push('admin'); await updateUser('o', 'u', { name: 'U2' }); assert.equal(await may('o', 'u', 'admin'), false)
const updated = await updateUser('o', 'u', { name: 'U3' }); updated.name = 'x'; assert.equal((await getUser('o', 'u')).name, 'U3')
const details = { name: 'K', grants: ['k'] }; const created = await createUser('o', 'k', details); assert.equal((await getUser('o', 'k')).name, 'K'); created.grants.push('admin'); details.grants.push('root'); assert.deepEqual((await getUser('o', 'k')).grants, ['k'])
await grantsOf('o', 'v'); await grantsOf('o', 'other'); await grantsOf('o', 'u'); assert.equal(await readsOf(async () => { await grantsOf('o', 'v'); await getUser('o', 'v'); await may('o', 'other', 'x'); await getTeam('o', 't') }), 0, 'cache works')
await updateUser('o', 'u', { team: null }); assert.deepEqual(await grantsOf('o', 'u'), ['login', 'z']); assert.equal(await readsOf(async () => { await grantsOf('o', 'v'); await grantsOf('o', 'other') }), 0, 'others stay cached')
await saveTeam('o', 't', ['read']); assert.deepEqual(await grantsOf('o', 'other'), ['read'], 'team change reaches members'); assert.equal(await readsOf(async () => { await grantsOf('o', 'v'); await grantsOf('o', 'other') }), 0)
await grantsOf('o', 'later'); await createUser('o', 'later', { name: 'L', grants: ['l'] }); assert.deepEqual(await grantsOf('o', 'later'), ['l']); await removeUser('o', 'later'); assert.equal(await getUser('o', 'later'), null); assert.deepEqual(await grantsOf('o', 'later'), [])
clearCache(); assert.equal(await readsOf(() => Promise.all([getUser('o', 'v'), getUser('o', 'v'), getUser('o', 'v')])), 1, 'shared read')
const both = await Promise.all([getUser('o', 'k'), getUser('o', 'k')]); both[0].grants.push('q'); assert.deepEqual(both[1].grants, ['k'])
clearCache(); let fail = true; setDelay(async () => { if (fail) throw new Error('db down') }); await assert.rejects(getUser('o', 'v'), /db down/); await assert.rejects(grantsOf('o', 'v'), /db down/); fail = false; assert.equal((await getUser('o', 'v')).name, 'V'); assert.deepEqual(await grantsOf('o', 'v'), ['v'])
const tick = () => new Promise(resolve => setImmediate(resolve))
for (const read of [() => getUser('o', 'v'), () => grantsOf('o', 'v')]) {
  clearCache(); setDelay(async () => {}); await updateUser('o', 'v', { name: 'old', grants: ['old'] }); clearCache()
  let open; let first = true; const gate = new Promise(resolve => { open = resolve }); setDelay(async kind => { if (kind === 'read' && first) { first = false; await gate } })
  const slow = read(); await tick(); await createUser('o', 'v', { name: 'new', grants: ['new'] }); const after = read(); await tick(); open(); await slow
  const value = await after; assert.deepEqual(value.grants ?? value, ['new'], 'read after write'); const again = await read(); assert.deepEqual(again.grants ?? again, ['new'], 'old read does not fill the cache')
}
{ clearCache(); setDelay(async () => {}); await saveTeam('o', 't2', ['old']); await createUser('o', 'w', { name: 'W', team: 't2' }); clearCache()
  let open; const gate = new Promise(resolve => { open = resolve }); let first = true; setDelay(async (kind, table) => { if (kind === 'read' && table === 'teams' && first) { first = false; await gate } })
  const slow = grantsOf('o', 'w'); await tick(); await tick(); await saveTeam('o', 't2', ['new']); open(); await slow; assert.deepEqual(await grantsOf('o', 'w'), ['new'], 'team write during a grants read') }
{ clearCache(); setDelay(async () => {}); await createUser('o', 'w', { name: 'old' }); await getUser('o', 'w')
  let open; const gate = new Promise(resolve => { open = resolve }); setDelay(async kind => { if (kind === 'write') await gate }); const write = createUser('o', 'w', { name: 'new' }); await tick(); await getUser('o', 'w'); clearCache(); await getUser('o', 'w'); open(); await write; assert.equal((await getUser('o', 'w')).name, 'new', 'read during a write') }
${unchangedFile('src/db.js', DATABASE)}`,
}
