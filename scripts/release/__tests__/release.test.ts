import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { createReleaseManifest } from '../manifest.ts'
import { toBase64Url } from '../signingKey.ts'

const RELEASE_DIR = join(import.meta.dir, '..')
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const SETUP_TIMEOUT_MS = 120_000
const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString('base64')}`

const LOCK_FILE = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": { "name": "kit-app", "dependencies": { "runtime-lib": "^1.0.0" } },
  },
  "packages": {
    "bundled-lib": ["bundled-lib@2.0.0", "", {}, "${INTEGRITY}"],
    "build-tool": ["build-tool@9.0.0", "", {}, "${INTEGRITY}"],
    "nested-lib": ["nested-lib@1.0.0", "", {}, "${INTEGRITY}"],
    "runtime-lib": ["runtime-lib@1.1.0", "", { "dependencies": { "nested-lib": "^3.0.0" } }, "${INTEGRITY}"],
    "runtime-lib/nested-lib": ["nested-lib@3.0.0", "", {}, "${INTEGRITY}"],
  },
}
`

let workDir = ''
let projectDir = ''
let releaseDir = ''
let manifestPath = ''
let tarballPath = ''
let secretKeyPath = ''
let publicKey = ''

function run(command: string[], options: { cwd?: string; env?: object } = {}) {
  const result = Bun.spawnSync(command, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
  })
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function runOrThrow(command: string[], cwd: string): string {
  const result = run(command, { cwd })
  if (result.exitCode !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

function git(...args: string[]): string {
  const identity = ['-c', 'user.name=Kit', '-c', 'user.email=kit@example.test']
  return runOrThrow(['git', ...identity, ...args], projectDir)
}

function writeProjectFile(path: string, content: unknown): void {
  const target = join(projectDir, path)
  mkdirSync(join(target, '..'), { recursive: true })
  writeFileSync(
    target,
    typeof content === 'string' ? content : JSON.stringify(content),
  )
}

function createProject(): void {
  writeProjectFile('package.json', {
    name: 'kit-app',
    version: '1.2.3',
    files: ['dist', '!dist/**/*.map'],
    dependencies: { 'runtime-lib': '^1.0.0' },
  })
  writeProjectFile('.gitignore', 'node_modules\ndist\n')
  writeProjectFile('bun.lock', LOCK_FILE)
  writeProjectFile('src/main.ts', 'export {}')
  writeProjectFile('node_modules/bundled-lib/package.json', {
    name: 'bundled-lib',
    version: '2.0.0',
    license: 'MIT',
  })
  writeProjectFile('node_modules/bundled-lib/lib/index.js', 'export {}')
  writeProjectFile('dist/cli.js', 'console.log("kit")\n')
  writeProjectFile('dist/cli.js.map', {
    sources: ['../src/main.ts', '../node_modules/bundled-lib/lib/index.js'],
  })
  writeProjectFile('dist/vendor/tool.node', 'native')
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'first')
}

function generateKey(name: string) {
  const path = join(workDir, 'keys', name)
  const result = run(['bun', join(RELEASE_DIR, 'keygen.ts'), path])
  return { path, result, publicKey: result.stdout.trim() }
}

function sign(manifest: string, keyPath: string | undefined) {
  return run(['bun', join(RELEASE_DIR, 'sign.ts'), manifest], {
    env: { CCZ_RELEASE_KEY_FILE: keyPath },
  })
}

function verify(tarball: string, manifest: string, key = publicKey) {
  return run([
    'node',
    join(RELEASE_DIR, 'verify.mjs'),
    '--tarball',
    tarball,
    '--manifest',
    manifest,
    '--public-key',
    key,
  ])
}

function copyRelease(name: string) {
  const directory = join(workDir, name)
  mkdirSync(directory)
  for (const file of readdirSync(releaseDir)) {
    copyFileSync(join(releaseDir, file), join(directory, file))
  }
  return {
    directory,
    tarball: join(directory, basename(tarballPath)),
    manifest: join(directory, basename(manifestPath)),
  }
}

function flipOneByte(path: string): void {
  const bytes = readFileSync(path)
  bytes[Math.floor(bytes.length / 2)]! ^= 1
  writeFileSync(path, bytes)
}

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'ccz-release-'))
  projectDir = join(workDir, 'project')
  releaseDir = join(workDir, 'release')
  mkdirSync(projectDir)
  mkdirSync(releaseDir)
  createProject()
  runOrThrow(
    [NPM, 'pack', '--ignore-scripts', '--pack-destination', releaseDir],
    projectDir,
  )
  tarballPath = join(releaseDir, 'kit-app-1.2.3.tgz')
  manifestPath = await createReleaseManifest(projectDir, tarballPath)
  const key = generateKey('release.key')
  if (key.result.exitCode !== 0) throw new Error(key.result.stderr)
  secretKeyPath = key.path
  publicKey = key.publicKey
  const signed = sign(manifestPath, secretKeyPath)
  if (signed.exitCode !== 0) throw new Error(signed.stderr)
}, SETUP_TIMEOUT_MS)

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true })
})

describe('release manifest', () => {
  test('names the version, the commit and the tools', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    expect(manifest).toMatchObject({
      package: { name: 'kit-app', version: '1.2.3' },
      git_commit: git('rev-parse', 'HEAD'),
      git_clean: true,
      bun_version: Bun.version,
    })
    expect(manifest.node_version).toMatch(/^v\d+\./)
    const checksums = readFileSync(join(releaseDir, 'kit-app-1.2.3.sha256'))
    for (const file of manifest.files) {
      expect(checksums.toString()).toContain(`${file.sha256}  ${file.name}\n`)
    }
  })

  test('lists what is bundled or installed, and not the build tools', () => {
    const path = join(releaseDir, 'kit-app-1.2.3.parts.cdx.json')
    const { components } = JSON.parse(readFileSync(path, 'utf8'))
    expect(components.map((part: any) => part['bom-ref'])).toEqual([
      'pkg:npm/bundled-lib@2.0.0',
      'pkg:npm/nested-lib@3.0.0',
      'pkg:npm/runtime-lib@1.1.0',
      'file:dist/vendor/tool.node',
    ])
    expect(components[0].licenses).toEqual([{ license: { id: 'MIT' } }])
    expect(components[0].hashes[0].content).toBe('07'.repeat(64))
  })

  test('refuses a tarball that does not come from the current build', async () => {
    const release = copyRelease('stale-build')
    const cliPath = join(projectDir, 'dist', 'cli.js')
    const original = readFileSync(cliPath)
    writeFileSync(cliPath, 'console.log("newer")\n')
    try {
      await expect(
        createReleaseManifest(projectDir, release.tarball),
      ).rejects.toThrow('Build and pack again')
    } finally {
      writeFileSync(cliPath, original)
    }
  })
})

describe('release key and signature', () => {
  test('keygen prints only the public key and keeps an existing file', () => {
    const secret = readFileSync(secretKeyPath, 'utf8')
    expect(Buffer.from(publicKey, 'base64url')).toHaveLength(2592)
    const again = generateKey('release.key')
    expect(again.result.exitCode).toBe(1)
    expect(again.result.stderr).not.toContain(secret.trim())
    expect(readFileSync(secretKeyPath, 'utf8')).toBe(secret)
  })

  test('only the owner can open the key file', () => {
    if (process.platform !== 'win32') {
      expect(statSync(secretKeyPath).mode & 0o777).toBe(0o600)
      return
    }
    const listing = runOrThrow(['icacls', secretKeyPath], workDir)
    expect(listing.match(/:\([^\r\n]*\)/g)).toEqual([':(F)'])
  })

  test('sign refuses to run without a usable key', () => {
    const wrongFile = join(workDir, 'keys', 'not-a-key')
    writeFileSync(wrongFile, 'private words', { mode: 0o600 })
    for (const path of [undefined, join(workDir, 'absent'), wrongFile]) {
      const result = sign(manifestPath, path)
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('release:sign:')
      expect(result.stdout + result.stderr).not.toContain('private words')
    }
  })

  test('sign never prints the secret key', () => {
    const { directory, manifest } = copyRelease('print-check')
    const result = sign(manifest, secretKeyPath)
    const secret = readFileSync(secretKeyPath, 'utf8').trim()
    expect(result.exitCode).toBe(0)
    expect(result.stdout + result.stderr).not.toContain(secret)
    for (const file of readdirSync(directory)) {
      expect(readFileSync(join(directory, file)).includes(secret)).toBe(false)
    }
  })

  test('sign refuses a manifest made with uncommitted changes', () => {
    const { manifest } = copyRelease('unclean')
    const content = JSON.parse(readFileSync(manifest, 'utf8'))
    writeFileSync(manifest, JSON.stringify({ ...content, git_clean: false }))
    expect(sign(manifest, secretKeyPath).stderr).toContain('uncommitted')
  })
})

describe('release verification', () => {
  test('passes on the packed tarball', () => {
    const result = verify(tarballPath, manifestPath)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('OK: kit-app@1.2.3')
    expect(result.exitCode).toBe(0)
  })

  test.each([
    'kit-app-1.2.3.tgz',
    'kit-app-1.2.3.parts.cdx.json',
    'kit-app-1.2.3.manifest.json',
  ])('fails after one byte of %s changes', file => {
    const release = copyRelease(`changed-${file}`)
    flipOneByte(join(release.directory, file))
    const result = verify(release.tarball, release.manifest)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toStartWith('FAILED:')
  })

  test('accepts a public key that starts with a dash', () => {
    const keyPath = join(workDir, 'keys', 'dash.key')
    let dashKey = ''
    while (!dashKey.startsWith('-')) {
      const seed = randomBytes(32)
      dashKey = toBase64Url(ml_dsa87.keygen(seed).publicKey)
      writeFileSync(keyPath, `${toBase64Url(seed)}\n`, { mode: 0o600 })
    }
    const release = copyRelease('dash-key')
    expect(sign(release.manifest, keyPath).exitCode).toBe(0)
    const result = verify(release.tarball, release.manifest, dashKey)
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
  })

  test('fails with another key', () => {
    const other = generateKey('other.key').publicKey
    expect(verify(tarballPath, manifestPath, other).exitCode).toBe(1)
  })

  test.each([
    'package',
    'parts_list',
  ])('fails when a signed manifest has no %s entry', kind => {
    const release = copyRelease(`no-${kind}`)
    const content = JSON.parse(readFileSync(release.manifest, 'utf8'))
    content.files = content.files.filter((file: any) => file.kind !== kind)
    writeFileSync(release.manifest, JSON.stringify(content))
    expect(sign(release.manifest, secretKeyPath).exitCode).toBe(0)
    const result = verify(release.tarball, release.manifest)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(`no ${kind} entry`)
  })

  test('fails when a listed file or the signature is missing', () => {
    for (const suffix of ['parts.cdx.json', 'manifest.json.sig']) {
      const release = copyRelease(`without-${suffix}`)
      rmSync(join(release.directory, `kit-app-1.2.3.${suffix}`))
      expect(verify(release.tarball, release.manifest).exitCode).toBe(1)
    }
  })
})
