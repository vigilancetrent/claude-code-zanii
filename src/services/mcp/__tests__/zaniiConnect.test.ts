import { describe, expect, test } from 'bun:test'
import type { ScopedMcpServerConfig } from '../types.js'
import {
  buildBuiltinZaniiConnectServers,
  filterZaniiConnectToolNames,
  isSensitiveHeaderName,
  matchesToolPattern,
  parsePendingApproval,
  withBuiltinZaniiConnect,
  ZANII_CONNECT_DEFAULT_URL,
} from '../zaniiConnect.js'

const KEY_ENV = { ZANII_CONNECT_API_KEY: 'nsk_test' }

describe('matchesToolPattern', () => {
  test('star matches everything', () => {
    expect(matchesToolPattern('sheets.readRange', '*')).toBe(true)
  })
  test('provider wildcard matches only that provider', () => {
    expect(matchesToolPattern('gmail.sendEmail', 'gmail.*')).toBe(true)
    expect(matchesToolPattern('gmailx.sendEmail', 'gmail.*')).toBe(false)
    expect(matchesToolPattern('calendar.listEvents', 'gmail.*')).toBe(false)
  })
  test('exact name matches only itself', () => {
    expect(matchesToolPattern('gmail.sendEmail', 'gmail.sendEmail')).toBe(true)
    expect(matchesToolPattern('gmail.listEmails', 'gmail.sendEmail')).toBe(
      false,
    )
  })
})

describe('filterZaniiConnectToolNames', () => {
  const tools = [
    'gmail.listEmails',
    'gmail.sendEmail',
    'calendar.listEvents',
    'sheets.readRange',
  ]
  test('returns all tools when no patterns are set', () => {
    expect(filterZaniiConnectToolNames(tools, t => t, undefined)).toEqual(tools)
  })
  test('keeps only matching tools', () => {
    expect(
      filterZaniiConnectToolNames(tools, t => t, ['gmail.*', 'calendar.*']),
    ).toEqual(['gmail.listEmails', 'gmail.sendEmail', 'calendar.listEvents'])
  })
  test('empty pattern list exposes nothing', () => {
    expect(filterZaniiConnectToolNames(tools, t => t, [])).toEqual([])
  })
})

describe('buildBuiltinZaniiConnectServers', () => {
  test('adds the http server when the key is set', () => {
    expect(buildBuiltinZaniiConnectServers(undefined, KEY_ENV)).toEqual({
      'zanii-connect': {
        type: 'http',
        url: ZANII_CONNECT_DEFAULT_URL,
        headers: { 'X-API-Key': 'nsk_test' },
        scope: 'dynamic',
      },
    })
  })
  test('is off without a key or with a blank key', () => {
    expect(buildBuiltinZaniiConnectServers(undefined, {})).toEqual({})
    expect(
      buildBuiltinZaniiConnectServers(undefined, {
        ZANII_CONNECT_API_KEY: '  ',
      }),
    ).toEqual({})
  })
  test('is off when disabled in settings', () => {
    expect(
      buildBuiltinZaniiConnectServers({ enabled: false }, KEY_ENV),
    ).toEqual({})
  })
  test('uses the URL override', () => {
    const servers = buildBuiltinZaniiConnectServers(undefined, {
      ...KEY_ENV,
      ZANII_CONNECT_URL: 'http://127.0.0.1:9999/mcp',
    })
    expect(servers['zanii-connect']).toMatchObject({
      url: 'http://127.0.0.1:9999/mcp',
    })
  })
})

describe('withBuiltinZaniiConnect', () => {
  test('a user entry with the same name wins', () => {
    const userEntry: ScopedMcpServerConfig = {
      type: 'http',
      url: 'https://example.test/mcp',
      scope: 'user',
    }
    const merged = withBuiltinZaniiConnect(
      { 'zanii-connect': userEntry },
      undefined,
      KEY_ENV,
    )
    expect(merged['zanii-connect']).toBe(userEntry)
  })
  test('adds the built-in entry next to other servers', () => {
    const other: ScopedMcpServerConfig = {
      type: 'http',
      url: 'https://other.test',
      scope: 'user',
    }
    const merged = withBuiltinZaniiConnect({ other }, undefined, KEY_ENV)
    expect(Object.keys(merged).sort()).toEqual(['other', 'zanii-connect'])
  })
})

describe('isSensitiveHeaderName', () => {
  test('redacts api key and authorization headers in any case', () => {
    expect(isSensitiveHeaderName('X-API-Key')).toBe(true)
    expect(isSensitiveHeaderName('Authorization')).toBe(true)
    expect(isSensitiveHeaderName('User-Agent')).toBe(false)
  })
})

describe('parsePendingApproval', () => {
  test('reads a pending approval result', () => {
    expect(
      parsePendingApproval(
        JSON.stringify({
          status: 'pending_approval',
          approval_id: 'apr_1',
          approval_url: 'https://vault.example/approve/apr_1',
          message: 'Share it',
        }),
      ),
    ).toEqual({
      approvalUrl: 'https://vault.example/approve/apr_1',
      approvalId: 'apr_1',
      message: 'Share it',
    })
  })
  test('ignores other results', () => {
    expect(parsePendingApproval('{"emails":[]}')).toBeNull()
    expect(parsePendingApproval('not json')).toBeNull()
    expect(parsePendingApproval('{broken')).toBeNull()
    expect(
      parsePendingApproval('{"status":"pending_approval","approval_url":""}'),
    ).toBeNull()
    expect(parsePendingApproval('[1,2]')).toBeNull()
  })
})
