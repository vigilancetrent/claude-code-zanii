import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NPM_PACKAGE_NAME } from '../product.js'

const REPO_ROOT = join(import.meta.dir, '..', '..', '..')

describe('NPM_PACKAGE_NAME', () => {
  test('is the package this repository publishes', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
    )
    expect(NPM_PACKAGE_NAME).toBe(manifest.name)
  })

  test('is the only package the update command installs', () => {
    const source = readFileSync(
      join(REPO_ROOT, 'src', 'cli', 'updateCCB.ts'),
      'utf8',
    )
    expect(source).toContain('const PACKAGE_NAME = NPM_PACKAGE_NAME')
    expect(source).not.toContain('claude-code-best')
  })
})
