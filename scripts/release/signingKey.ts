import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'

export const KEY_FILE_VARIABLE = 'CCZ_RELEASE_KEY_FILE'
const SEED_BYTES = 32
const OWNER_ONLY_MODE = 0o600
const OTHERS_MODE_BITS = 0o077
const SEED_PATTERN = /^[A-Za-z0-9_-]{43}$/
const isWindows = process.platform === 'win32'

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

function restrictToOwnerOnWindows(path: string): void {
  const systemDir = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const account = execFileSync(
    join(systemDir, 'whoami.exe'),
    ['/user', '/fo', 'csv', '/nh'],
    {
      encoding: 'utf8',
    },
  )
  const sid = account.match(/S-1-[\d-]+/)?.[0]
  if (!sid) throw new Error('the current Windows user has no SID')
  execFileSync(
    join(systemDir, 'icacls.exe'),
    [path, '/inheritance:r', '/grant:r', `*${sid}:F`],
    {
      stdio: 'ignore',
    },
  )
}

export function createKeyFile(path: string): string {
  mkdirSync(dirname(path), { recursive: true })
  closeSync(openSync(path, 'wx', OWNER_ONLY_MODE))
  try {
    if (isWindows) restrictToOwnerOnWindows(path)
    const seed = randomBytes(SEED_BYTES)
    writeFileSync(path, `${toBase64Url(seed)}\n`)
    return toBase64Url(ml_dsa87.keygen(seed).publicKey)
  } catch (error) {
    rmSync(path, { force: true })
    throw error
  }
}

export function loadSigningKey(path: string | undefined) {
  if (!path) throw new Error(`${KEY_FILE_VARIABLE} is not set`)
  let text: string
  let mode: number
  try {
    mode = statSync(path).mode
    text = readFileSync(path, 'utf8').trim()
  } catch {
    throw new Error(`the key file in ${KEY_FILE_VARIABLE} cannot be read`)
  }
  if (!isWindows && (mode & OTHERS_MODE_BITS) !== 0) {
    throw new Error('other users can open the key file. Run chmod 600 on it.')
  }
  if (!SEED_PATTERN.test(text)) {
    throw new Error('the key file does not hold a release key')
  }
  return ml_dsa87.keygen(new Uint8Array(Buffer.from(text, 'base64url')))
}
