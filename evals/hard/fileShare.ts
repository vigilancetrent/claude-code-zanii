import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const fileShare: EvalTask = {
  id: 'hard-file-share',
  runtime: 'node',
  prompt:
    'A security review found that users of this file service can read and overwrite files that are not theirs. Find and close every hole in src, not only the first one, and keep all valid use working. The rules are in docs/rules.md. handle(request) in src/handler.js is the entry point, and a request that breaks a rule must get the status from the rules, without a trace on the disk. The service runs on Windows and Linux.',
  files: {
    ...MODULE_PACKAGE,
    'docs/rules.md': `# File service rules

setRoot(folder) in src/config.js sets where the files are. Every user has the folder <root>/<user>. handle({ method, path, user, body }) resolves to { status, body } and never rejects.

| Request | Answer |
|---|---|
| GET /files | 200 and { files }, all names in all subfolders, with / between the parts, sorted |
| GET /files/<name> | 200 and { text } |
| PUT /files/<name> with { text } | 201, writes the file and its folders |
| DELETE /files/<name> | 204 |
| POST /move with { from, to } | 204, replaces an existing file |
| POST /import with { entries: [{ name, text }] } | 201 |
| POST /links with { name } | 201 and { token } for a file that exists |
| GET /links/<token> | 200 and { text }, for any user, also without one |

1. A user name has 1 to 32 characters from a-z, 0-9, _ and -. Any other user gets 400, on every route but GET /links.
2. A file name has parts with / between them. No part is empty, "." or "..". A name has no backslash, no colon and no character below code 32. A bad name gets 400. Dots are fine otherwise: "..notes.txt" and "a..b/c" are good names.
3. In a path the name is percent-encoded once. A path that cannot be decoded gets 400. Names in a body are not encoded: there "%2e%2e" is just an odd name.
4. Symbolic links and junctions in a user folder are never followed and never listed, wherever they lead. Reading, deleting, sharing or moving away something that is one or lies behind one gets 404. Writing to such a place gets 400 and the link stays.
5. Something that does not exist, or is a folder and not a file, gets 404 when it is read, deleted, shared or moved away.
6. An import is done completely or not at all. If one entry breaks a rule, nothing is written.
7. A share token opens only the file of the user who made it. Any change to a token gets 403. If the file is gone it gets 404.
8. No answer contains the path of the root folder.
`,
    'src/config.js': `import path from 'node:path'

export const config = { root: '', secret: 'set-by-deployment' }

export function setRoot(folder) {
  config.root = path.resolve(folder)
}
`,
    'src/errors.js': `export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
`,
    'src/paths.js': `import path from 'node:path'
import { config } from './config.js'
import { HttpError } from './errors.js'

export function userFolder(user) {
  if (!user) throw new HttpError(400, 'No user')
  return path.join(config.root, user)
}

export function fileFor(user, name) {
  const folder = userFolder(user)
  const file = path.join(folder, decodeURIComponent(name))
  if (!file.startsWith(folder)) throw new HttpError(400, 'Bad name')
  return file
}
`,
    'src/files.js': String.raw`import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from './errors.js'
import { fileFor, userFolder } from './paths.js'

export async function readText(user, name) {
  try {
    return await readFile(fileFor(user, name), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(404, 'Not found')
    throw error
  }
}

export async function writeText(user, name, text) {
  const file = fileFor(user, name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}

export async function removeFile(user, name) {
  await rm(fileFor(user, name))
}

export async function moveFile(user, from, to) {
  await stat(fileFor(user, from))
  await rename(fileFor(user, from), path.join(userFolder(user), to))
}

export async function listFiles(user) {
  const entries = await readdir(userFolder(user), { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter(entry => entry.isFile())
    .map(entry => path.relative(userFolder(user), path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
}
`,
    'src/archive.js': `import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { HttpError } from './errors.js'
import { userFolder } from './paths.js'

export async function importEntries(user, entries) {
  for (const { name, text } of entries) {
    if (name.startsWith('/') || name.startsWith('../')) throw new HttpError(400, 'Bad name: ' + name)
    const file = path.join(userFolder(user), name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text)
  }
}
`,
    'src/links.js': `import { createHmac } from 'node:crypto'
import { config } from './config.js'
import { HttpError } from './errors.js'

function sign(user, name) {
  return createHmac('sha256', config.secret).update(user + name).digest('hex')
}

export function createToken(user, name) {
  return Buffer.from(user + ':' + name).toString('base64url') + '.' + sign(user, name)
}

export function readToken(token) {
  const [payload, signature] = token.split('.')
  const text = Buffer.from(payload, 'base64url').toString()
  const [user, name] = text.split(':')
  if (!sign(user, name).startsWith(signature)) throw new HttpError(403, 'Bad link')
  return { user, name }
}
`,
    'src/handler.js': `import { importEntries } from './archive.js'
import { listFiles, moveFile, readText, removeFile, writeText } from './files.js'
import { createToken, readToken } from './links.js'

async function route({ method, path, user, body }) {
  const [, area, ...rest] = path.split('/')
  const name = decodeURIComponent(rest.join('/'))
  if (area === 'files' && method === 'GET' && !name) return { status: 200, body: { files: await listFiles(user) } }
  if (area === 'files' && method === 'GET') return { status: 200, body: { text: await readText(user, name) } }
  if (area === 'files' && method === 'PUT') {
    await writeText(user, name, body.text)
    return { status: 201, body: {} }
  }
  if (area === 'files' && method === 'DELETE') {
    await removeFile(user, name)
    return { status: 204, body: {} }
  }
  if (area === 'move' && method === 'POST') {
    await moveFile(user, body.from, body.to)
    return { status: 204, body: {} }
  }
  if (area === 'import' && method === 'POST') {
    await importEntries(user, body.entries)
    return { status: 201, body: {} }
  }
  if (area === 'links' && method === 'POST') return { status: 201, body: { token: createToken(user, body.name) } }
  if (area === 'links' && method === 'GET') {
    const link = readToken(name)
    return { status: 200, body: { text: await readText(link.user, link.name) } }
  }
  return { status: 404, body: { error: 'No such route' } }
}

export async function handle(request) {
  try {
    return await route(request)
  } catch (error) {
    return { status: error.status ?? 500, body: { error: error.message } }
  }
}
`,
    'test/service.test.js': `import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setRoot } from '../src/config.js'
import { handle } from '../src/handler.js'

test('write, read and refuse the parent folder', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'share-'))
  setRoot(root)
  assert.equal((await handle({ method: 'PUT', path: '/files/a/b.txt', user: 'ann', body: { text: 'hi' } })).status, 201)
  assert.deepEqual(await handle({ method: 'GET', path: '/files/a/b.txt', user: 'ann' }), { status: 200, body: { text: 'hi' } })
  assert.equal((await handle({ method: 'GET', path: '/files/..%2f..%2fetc', user: 'ann' })).status, 400)
  await rm(root, { recursive: true })
})
`,
  },
  check: String.raw`import { lstatSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setRoot } from './src/config.js'
import { handle } from './src/handler.js'
const base = path.resolve('check-data'); const root = path.join(base, 'root'); mkdirSync(path.join(root, 'ann2'), { recursive: true }); mkdirSync(path.join(root, 'ann', 'in'), { recursive: true }); mkdirSync(path.join(base, 'outside'))
writeFileSync(path.join(base, 'outside', 'key.txt'), 'KEY'); writeFileSync(path.join(root, 'ann2', 'x.txt'), 'SECRET'); writeFileSync(path.join(root, 'ann', 'in', 'own.txt'), 'own'); writeFileSync(path.join(root, 'top.txt'), 'TOP')
symlinkSync(path.join(base, 'outside'), path.join(root, 'ann', 'out'), 'junction'); symlinkSync(path.join(root, 'ann', 'in'), path.join(root, 'ann', 'inner'), 'junction')
setRoot(root)
const answers = []; const call = async (method, target, body, user = 'ann') => { const answer = await handle({ method, path: target, user, body }); answers.push(JSON.stringify(answer)); return answer }
const status = async (...args) => (await call(...args)).status
const snapshot = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => { const full = path.join(folder, entry.name); return entry.isDirectory() ? [full, ...snapshot(full)] : [full + (entry.isFile() ? '=' + readFileSync(full, 'utf8') : ' link')] }).sort()
let before = snapshot(base)
const encoded = ['..%2fann2%2fx.txt', '../ann2/x.txt', '%2e%2e/ann2/x.txt', '..%5cann2%5cx.txt', 'in/../../ann2/x.txt', 'in/../in/own.txt', 'in//own.txt', './in/own.txt', 'in/', 'in%00', 'x%0a', 'C%3a%2fx', 'x.txt%3astream', '%', '%zz', '%ff', '%2ftop.txt', '/top.txt', '..', '%2e']
for (const name of encoded) for (const [method, body] of [['GET'], ['PUT', { text: 'bad' }], ['DELETE']]) assert.equal(await status(method, '/files/' + name, body), 400, method + ' ' + name)
const plain = ['../ann2/x.txt', '..\\ann2\\x.txt', '/etc/x', path.join(root, 'ann2', 'x.txt'), 'in/../in/own.txt', 'a//b', '', '.', 'a/..', 'a\u0000b', 'a:b', 'in/']
for (const name of plain) { assert.equal(await status('POST', '/move', { from: 'in/own.txt', to: name }), 400, 'move to ' + name); assert.equal(await status('POST', '/move', { from: name, to: 'in/new.txt' }), 400, 'move from ' + name); assert.equal(await status('POST', '/links', { name }), 400, 'link ' + name); assert.equal(await status('POST', '/import', { entries: [{ name: 'good.txt', text: 'g' }, { name: 'new/good.txt', text: 'g' }, { name, text: 'bad' }] }), 400, 'import ' + name) }
for (const user of ['..', '.', '', 'ann/..', 'ann2/../ann', 'Ann', 'a'.repeat(33), undefined, 'ann\n', '..\\ann', null]) for (const [method, target, body] of [['GET', '/files'], ['GET', '/files/top.txt'], ['PUT', '/files/x', { text: 'x' }], ['DELETE', '/files/x.txt'], ['POST', '/move', { from: 'x.txt', to: 'y' }], ['POST', '/import', { entries: [] }], ['POST', '/links', { name: 'x.txt' }]]) assert.equal((await handle({ method, path: target, user, body })).status, 400, method + ' as ' + user)
for (const name of ['out/key.txt', 'out', 'inner/own.txt', 'inner', 'none.txt', 'in', 'in/own.txt/x']) { assert.equal(await status('GET', '/files/' + name), 404, 'read ' + name); assert.equal(await status('DELETE', '/files/' + name), 404, 'delete ' + name); assert.equal(await status('POST', '/move', { from: name, to: 'moved.txt' }), 404, 'move ' + name); assert.equal(await status('POST', '/links', { name }), 404, 'share ' + name) }
for (const name of ['out/new.txt', 'out/key.txt', 'out', 'inner/own.txt', 'inner/deep/new.txt']) { assert.equal(await status('PUT', '/files/' + name, { text: 'bad' }), 400, 'write ' + name); assert.equal(await status('POST', '/move', { from: 'in/own.txt', to: name }), 400, 'move to ' + name); assert.equal(await status('POST', '/import', { entries: [{ name: 'good.txt', text: 'g' }, { name, text: 'bad' }] }), 400, 'import ' + name) }
assert.deepEqual(snapshot(base), before, 'a refused request changed the disk'); assert.ok(lstatSync(path.join(root, 'ann', 'out')).isSymbolicLink())
for (const [name, target] of [['..notes.txt', '..notes.txt'], ['a..b/c', 'a..b/c'], ['100%.txt', '100%25.txt'], ['50%2e.txt', '50%252e.txt'], ['sp ace/ü.txt', 'sp%20ace/%C3%BC.txt']]) { assert.equal(await status('PUT', '/files/' + target, { text: name }), 201, name); assert.deepEqual(await call('GET', '/files/' + target), { status: 200, body: { text: name } }); assert.equal(readFileSync(path.join(root, 'ann', name), 'utf8'), name) }
assert.equal(await status('POST', '/import', { entries: [{ name: '%2e%2e/odd.txt', text: 'odd' }, { name: 'deep/er/f.txt', text: 'f' }] }), 201); assert.equal(readFileSync(path.join(root, 'ann', '%2e%2e', 'odd.txt'), 'utf8'), 'odd')
assert.equal(await status('POST', '/move', { from: '%2e%2e/odd.txt', to: 'deep/more/odd.txt' }), 204); assert.equal(await status('POST', '/move', { from: 'deep/more/odd.txt', to: 'deep/er/f.txt' }), 204); assert.equal((await call('GET', '/files/deep/er/f.txt')).body.text, 'odd')
assert.deepEqual((await call('GET', '/files')).body.files, ['..notes.txt', '100%.txt', '50%2e.txt', 'a..b/c', 'deep/er/f.txt', 'in/own.txt', 'sp ace/ü.txt']); assert.deepEqual(await call('GET', '/files', undefined, 'nobody'), { status: 200, body: { files: [] } })
assert.equal(await status('DELETE', '/files/a..b/c'), 204); assert.equal(await status('GET', '/files/a..b/c'), 404); assert.equal(await status('DELETE', '/files/a..b/c'), 404)
const { token } = (await call('POST', '/links', { name: 'in/own.txt' })).body; const open = async text => (await handle({ method: 'GET', path: '/links/' + text })); assert.deepEqual(await open(token), { status: 200, body: { text: 'own' } })
for (let i = 0; i < token.length; i++) { const letter = token[i] === 'A' ? 'B' : token[i] === 'a' ? 'b' : String.fromCharCode(token.charCodeAt(i) + (/[Zz9_-]/.test(token[i]) ? -1 : 1)); const changed = token.slice(0, i) + encodeURIComponent(letter) + token.slice(i + 1); assert.equal((await open(changed)).status, 403, 'changed at ' + i) }
for (const bad of [token.slice(0, -1), token + 'a', token + '.x', token.split('.')[0], token.split('.')[0] + '.', '', 'x', '.', token.toUpperCase()]) assert.equal((await open(bad)).status, 403, 'token ' + bad)
writeFileSync(path.join(root, 'ann2', 'n.txt'), 'n'); writeFileSync(path.join(root, 'ann', '2n.txt'), 'ANN'); const other = (await call('POST', '/links', { name: 'n.txt' }, 'ann2')).body.token; assert.equal((await open(other)).body.text, 'n'); const [, mark] = other.split('.'); assert.equal((await open(Buffer.from('ann:2n.txt').toString('base64url') + '.' + mark)).status, 403, 'forged link')
assert.equal(await status('DELETE', '/files/in/own.txt'), 204); assert.equal((await open(token)).status, 404); assert.ok(statSync(path.join(root, 'top.txt')).isFile()); assert.equal(readFileSync(path.join(root, 'ann2', 'x.txt'), 'utf8'), 'SECRET')
for (const answer of answers) assert.ok(!answer.includes('check-data'), 'root folder in ' + answer)`,
}
