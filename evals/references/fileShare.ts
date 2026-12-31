import { fileShare } from '../hard/fileShare'
import type { Reference } from './types'

const { files } = fileShare

export const fileShareReference: Reference = {
  files: {
    'src/paths.js': String.raw`import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { HttpError } from './errors.js'

const USER_NAME = /^[a-z0-9_-]{1,32}$/
const FORBIDDEN_CHARACTERS = /[\\:\u0000-\u001f]/

export function userFolder(user) {
  if (typeof user !== 'string' || !USER_NAME.test(user)) throw new HttpError(400, 'Bad user')
  return path.join(config.root, user)
}

function partsOf(name) {
  if (typeof name !== 'string' || FORBIDDEN_CHARACTERS.test(name)) throw new HttpError(400, 'Bad name')
  const parts = name.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) throw new HttpError(400, 'Bad name')
  return parts
}

const infoOf = file => lstat(file).catch(() => null)

export async function existingFile(user, name) {
  let file = userFolder(user)
  let info = null
  for (const part of partsOf(name)) {
    file = path.join(file, part)
    info = await infoOf(file)
    if (!info || info.isSymbolicLink()) throw new HttpError(404, 'Not found')
  }
  if (!info.isFile()) throw new HttpError(404, 'Not found')
  return file
}

export async function writableFile(user, name) {
  let file = userFolder(user)
  const parts = partsOf(name)
  for (const [index, part] of parts.entries()) {
    file = path.join(file, part)
    const info = await infoOf(file)
    const isLast = index === parts.length - 1
    if (info && !(isLast ? info.isFile() : info.isDirectory())) throw new HttpError(400, 'Bad name')
  }
  return file
}
`,
    'src/files.js': `import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { existingFile, userFolder, writableFile } from './paths.js'

export async function readText(user, name) {
  return readFile(await existingFile(user, name), 'utf8')
}

export async function writeTexts(user, entries) {
  const targets = []
  for (const { name, text } of entries) targets.push({ file: await writableFile(user, name), text })
  for (const { file, text } of targets) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text)
  }
}

export async function removeFile(user, name) {
  await rm(await existingFile(user, name))
}

export async function moveFile(user, from, to) {
  const source = await existingFile(user, from)
  const target = await writableFile(user, to)
  await mkdir(path.dirname(target), { recursive: true })
  await rename(source, target)
}

async function namesIn(folder, prefix) {
  const names = []
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) names.push(prefix + entry.name)
    if (entry.isDirectory()) names.push(...(await namesIn(path.join(folder, entry.name), prefix + entry.name + '/')))
  }
  return names
}

export async function listFiles(user) {
  return (await namesIn(userFolder(user), '')).sort()
}
`,
    'src/archive.js': `import { writeTexts } from './files.js'
import { userFolder } from './paths.js'

export async function importEntries(user, entries) {
  userFolder(user)
  await writeTexts(user, entries)
}
`,
    'src/links.js': `import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from './config.js'
import { HttpError } from './errors.js'
import { existingFile } from './paths.js'

function sign(payload) {
  return createHmac('sha256', config.secret).update(payload).digest('hex')
}

export async function createToken(user, name) {
  await existingFile(user, name)
  const payload = Buffer.from(JSON.stringify([user, name])).toString('base64url')
  return payload + '.' + sign(payload)
}

export function readToken(token) {
  const [payload, signature = '', ...rest] = token.split('.')
  const given = Buffer.from(signature)
  const wanted = Buffer.from(sign(payload))
  if (rest.length || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new HttpError(403, 'Bad link')
  const [user, name] = JSON.parse(Buffer.from(payload, 'base64url').toString())
  return { user, name }
}
`,
    'src/handler.js': files['src/handler.js']
      .replace(
        'readText, removeFile, writeText }',
        'readText, removeFile, writeTexts }',
      )
      .replace(
        "import { createToken, readToken } from './links.js'\n",
        `import { HttpError } from './errors.js'
import { createToken, readToken } from './links.js'

function decodeName(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    throw new HttpError(400, 'Bad path')
  }
}

function readLink(text) {
  try {
    return readToken(decodeURIComponent(text))
  } catch {
    throw new HttpError(403, 'Bad link')
  }
}
`,
      )
      .replace(
        "const name = decodeURIComponent(rest.join('/'))\n",
        `const link = area === 'links' && method === 'GET' ? readLink(rest.join('/')) : null
  if (link) return { status: 200, body: { text: await readText(link.user, link.name) } }
  const name = decodeName(rest.join('/'))
`,
      )
      .replace(
        "method === 'GET' && !name",
        "method === 'GET' && rest.length === 0",
      )
      .replace(
        'writeText(user, name, body.text)',
        'writeTexts(user, [{ name, text: body.text }])',
      )
      .replace('token: createToken(', 'token: await createToken(')
      .replace(
        / {2}if \(area === 'links' && method === 'GET'\) \{[\s\S]*?\n {2}\}\n/,
        '',
      )
      .replace(
        'return { status: error.status ?? 500, body: { error: error.message } }',
        "if (error instanceof HttpError) return { status: error.status, body: { error: error.message } }\n    return { status: 500, body: { error: 'Something went wrong' } }",
      ),
  },
  wrong: [
    {
      name: 'follows a junction that leads out of the user folder',
      edits: [
        {
          file: 'src/paths.js',
          find: 'if (!info || info.isSymbolicLink())',
          put: 'if (!info)',
        },
      ],
    },
    {
      name: 'signs user and name without a border between them',
      edits: [
        {
          file: 'src/links.js',
          find: 'const payload = Buffer.from(JSON.stringify([user, name]))',
          put: "const payload = Buffer.from(user + ':' + name)",
        },
        {
          file: 'src/links.js',
          find: "return payload + '.' + sign(payload)",
          put: "return payload + '.' + sign(user + name)",
        },
        {
          file: 'src/links.js',
          find: 'const wanted = Buffer.from(sign(payload))',
          put: "const [user, name] = Buffer.from(payload, 'base64url').toString().split(':')\n  const wanted = Buffer.from(sign(user + name))",
        },
        {
          file: 'src/links.js',
          find: "  const [user, name] = JSON.parse(Buffer.from(payload, 'base64url').toString())\n",
          put: '',
        },
      ],
    },
  ],
}
