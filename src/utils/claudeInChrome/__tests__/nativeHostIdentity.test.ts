import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildNativeHostManifest,
  CCZ_NATIVE_HOST_NAME,
  CLAUDE_NATIVE_HOST_NAME,
  nativeHostsToRegister,
  wantsClaudeExtension,
} from '../nativeHostIdentity.js'

const REPO_ROOT = join(import.meta.dir, '..', '..', '..', '..')
const CCZ_ORIGIN = 'chrome-extension://nbeaolfmjgaomjlgfhjlngpajaofifkd/'

describe('nativeHostsToRegister', () => {
  test('by default ccz registers only its own host, in its own folder', () => {
    const hosts = nativeHostsToRegister(undefined)
    expect(hosts).toHaveLength(1)
    expect(hosts[0].name).toBe(CCZ_NATIVE_HOST_NAME)
    expect(hosts[0].windowsFolder).toBe('Claude Code Zanii')
    expect(hosts[0].allowedOrigins).toEqual([CCZ_ORIGIN])
  })

  test('the ccz host never shares a name or folder with Claude Code', () => {
    for (const choice of [undefined, 'ccz', 'claude', 'other']) {
      const cczHost = nativeHostsToRegister(choice)[0]
      expect(cczHost.name).not.toBe(CLAUDE_NATIVE_HOST_NAME)
      expect(cczHost.windowsFolder).not.toBe('Claude Code')
    }
  })

  test('the Claude host is registered only when the user asks for the Claude extension', () => {
    expect(wantsClaudeExtension('claude')).toBe(true)
    expect(wantsClaudeExtension('ccz')).toBe(false)
    expect(wantsClaudeExtension(undefined)).toBe(false)
    const names = nativeHostsToRegister('claude').map(host => host.name)
    expect(names).toEqual([CCZ_NATIVE_HOST_NAME, CLAUDE_NATIVE_HOST_NAME])
  })

  test('the host name is one Chrome accepts', () => {
    expect(CCZ_NATIVE_HOST_NAME).toMatch(/^[a-z0-9_]+(\.[a-z0-9_]+)*$/)
  })
})

describe('buildNativeHostManifest', () => {
  test('writes the fields Chrome reads', () => {
    const [registration] = nativeHostsToRegister(undefined)
    expect(buildNativeHostManifest(registration, 'C:\\host.bat')).toEqual({
      name: CCZ_NATIVE_HOST_NAME,
      description: 'ccz Browser Extension Native Host',
      path: 'C:\\host.bat',
      type: 'stdio',
      allowed_origins: [CCZ_ORIGIN],
    })
  })
})

describe('the parts that must agree', () => {
  test('the ccz extension connects to the host name ccz registers', () => {
    const config = readFileSync(
      join(REPO_ROOT, 'chrome-extension', 'background', 'config.js'),
      'utf8',
    )
    expect(config).toContain(`HOST_NAME = '${CCZ_NATIVE_HOST_NAME}'`)
  })

  test('startup never opens a browser page', () => {
    const setup = readFileSync(
      join(REPO_ROOT, 'src', 'utils', 'claudeInChrome', 'setup.ts'),
      'utf8',
    )
    expect(setup).not.toContain('openInChrome')
    expect(setup).not.toContain('reconnect')
  })
})
