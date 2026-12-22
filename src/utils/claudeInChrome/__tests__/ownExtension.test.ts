import { afterEach, describe, expect, test } from 'bun:test'
import {
  getSecureSocketPath,
  isUsingOwnExtension,
  pickOwnExtension,
  useOwnExtensionSockets,
} from '../common.js'

afterEach(() => {
  delete process.env.CCZ_OWN_BROWSER_EXTENSION
  delete process.env.CCZ_BROWSER_EXTENSION
})

describe('ccz extension sockets', () => {
  test('the ccz extension gets its own pipe, apart from the Claude one', () => {
    const claudePath = getSecureSocketPath()
    expect(claudePath).toContain('claude-mcp-browser-bridge-')
    useOwnExtensionSockets()
    expect(isUsingOwnExtension()).toBe(true)
    expect(getSecureSocketPath()).toContain('ccz-browser-bridge-')
    expect(getSecureSocketPath()).not.toBe(claudePath)
  })

  test('CCZ_BROWSER_EXTENSION forces the choice', () => {
    process.env.CCZ_BROWSER_EXTENSION = 'ccz'
    expect(pickOwnExtension()).toBe(true)
    process.env.CCZ_BROWSER_EXTENSION = 'claude'
    expect(pickOwnExtension()).toBe(false)
  })
})
