import type { Reference } from './types'

export const staleCacheReference: Reference = {
  files: {
    'src/cache.js': `const entries = new Map()

export async function cached(key, load) {
  if (!entries.has(key)) {
    const pending = load()
    entries.set(key, pending)
    pending.catch(() => {
      if (entries.get(key) === pending) entries.delete(key)
    })
  }
  return structuredClone(await entries.get(key))
}

export function forget(key) {
  entries.delete(key)
}

export function clearCache() {
  entries.clear()
}
`,
    'src/keys.js': `export function userKey(org, id) {
  return JSON.stringify(['user', org, id])
}

export function teamKey(org, name) {
  return JSON.stringify(['team', org, name])
}
`,
    'src/users.js': `import { cached, forget } from './cache.js'
import { deleteRow, readRow, writeRow } from './db.js'
import { userKey } from './keys.js'

export async function getUser(org, id) {
  const key = userKey(org, id)
  return cached(key, () => readRow('users', key))
}

async function saveUser(user) {
  const key = userKey(user.org, user.id)
  await writeRow('users', key, user)
  forget(key)
  return user
}

export async function createUser(org, id, details) {
  return saveUser({ org, id, name: details.name, team: details.team ?? null, grants: [...(details.grants ?? [])] })
}

export async function updateUser(org, id, changes) {
  const user = await getUser(org, id)
  if (!user) throw new Error('No such user')
  return saveUser(structuredClone({ ...user, ...changes }))
}

export async function removeUser(org, id) {
  await deleteRow('users', userKey(org, id))
  forget(userKey(org, id))
}
`,
    'src/permissions.js': `import { getTeam } from './teams.js'
import { getUser } from './users.js'

export async function grantsOf(org, id) {
  const user = await getUser(org, id)
  if (!user) return []
  const team = user.team ? await getTeam(org, user.team) : null
  return [...new Set([...user.grants, ...(team?.grants ?? [])])].sort()
}

export async function may(org, id, grant) {
  return (await grantsOf(org, id)).includes(grant)
}
`,
  },
  wrong: [
    {
      name: 'an old read that ends after a write fills the cache again',
      edits: [
        {
          file: 'src/cache.js',
          find: '    pending.catch(() => {',
          put: '    pending.then(value => entries.set(key, value), () => {})\n    pending.catch(() => {',
        },
      ],
    },
    {
      name: 'joins the parts of a key with a colon',
      edits: [
        {
          file: 'src/keys.js',
          find: "JSON.stringify(['user', org, id])",
          put: "'user:' + org + ':' + id",
        },
      ],
    },
    {
      name: 'gives every caller the same object',
      edits: [
        {
          file: 'src/cache.js',
          find: 'structuredClone(await entries.get(key))',
          put: 'entries.get(key)',
        },
      ],
    },
  ],
}
