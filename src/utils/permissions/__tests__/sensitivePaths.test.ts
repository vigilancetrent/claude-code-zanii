import { describe, expect, test } from 'bun:test'
import { isSensitivePath, sensitiveFileExclusionGlobs } from '../sensitivePaths'

describe('isSensitivePath', () => {
  test.each([
    '/repo/.env',
    '/repo/.env.local',
    '/repo/.env.production',
    'C:\\Users\\me\\project\\.ENV',
    '/home/me/.ssh/id_rsa',
    '/home/me/.ssh/config',
    '/home/me/.ssh',
    '/backup/id_ed25519',
    '/repo/certs/server.pem',
    '/repo/certs/server.key',
    '/repo/certs/store.p12',
    '/repo/certs/store.pfx',
    '/home/me/.aws/credentials',
    '/home/me/.gnupg/secring.gpg',
    '/home/me/.azure/accessTokens.json',
    '/home/me/.kube/config',
    '/home/me/.docker/config.json',
    '/home/me/.npmrc',
    '/home/me/.netrc',
    '/home/me/.git-credentials',
    '/home/me/.zaniicode/.credentials.json',
    '/home/me/.claude/.credentials.json',
    'C:\\repo\\.env.',
    'C:\\repo\\id_rsa ',
  ])('treats %s as sensitive', path => {
    expect(isSensitivePath(path)).toBe(true)
  })

  test.each([
    '/repo/src/index.ts',
    '/repo/.env.example',
    '/repo/.env.sample',
    '/repo/.env.template',
    '/repo/environment.ts',
    '/repo/docs/env.md',
    '/home/me/.ssh-notes.txt',
    '/home/me/id_rsa.pub',
    '/repo/.docker/compose.yml',
    '/repo/config.json',
    '/repo/keys.ts',
    '/repo/.gitignore',
    '/home/me/.zaniicode/settings.json',
    '',
  ])('treats %s as ordinary', path => {
    expect(isSensitivePath(path)).toBe(false)
  })
})

describe('sensitiveFileExclusionGlobs', () => {
  test('excludes secret files and folders and keeps env templates', () => {
    const globs = sensitiveFileExclusionGlobs()
    expect(globs).toContain('!**/.env')
    expect(globs).toContain('!**/.env.*')
    expect(globs).toContain('!**/*.pem')
    expect(globs).toContain('!**/.ssh/**')
    expect(globs).toContain('!**/.docker/config.json')
    expect(globs.indexOf('**/.env.example')).toBeGreaterThan(
      globs.indexOf('!**/.env.*'),
    )
  })
})
