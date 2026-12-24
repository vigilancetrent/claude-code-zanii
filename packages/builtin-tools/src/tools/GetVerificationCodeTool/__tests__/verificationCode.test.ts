import { describe, expect, test } from 'bun:test'
import {
  extractVerificationCode,
  registrableDomain,
  senderAddressDomain,
  senderMatchesDomain,
} from '../verificationCode'
import { buildGmailQuery, isFresh, parseTabUrl } from '../mcpSources'

describe('registrableDomain', () => {
  test('strips subdomains', () => {
    expect(registrableDomain('https://accounts.github.com/login')).toBe(
      'github.com',
    )
  })
  test('keeps three labels for multi-label public suffixes', () => {
    expect(registrableDomain('https://login.shop.example.co.uk/x')).toBe(
      'example.co.uk',
    )
  })
  test('rejects non-web schemes, IPs and bare suffixes', () => {
    expect(registrableDomain('chrome://settings')).toBeNull()
    expect(registrableDomain('http://127.0.0.1:3000')).toBeNull()
    expect(registrableDomain('https://localhost/')).toBeNull()
    expect(registrableDomain('https://co.uk/')).toBeNull()
    expect(registrableDomain('not a url')).toBeNull()
  })
})

describe('sender matching', () => {
  test('parses display-name addresses', () => {
    expect(senderAddressDomain('GitHub <noreply@GitHub.com>')).toBe(
      'github.com',
    )
    expect(senderAddressDomain('noreply@mail.github.com')).toBe(
      'mail.github.com',
    )
    expect(senderAddressDomain('no address')).toBeNull()
  })
  test('accepts the domain and its subdomains', () => {
    expect(senderMatchesDomain('github.com', 'github.com')).toBe(true)
    expect(senderMatchesDomain('mail.github.com', 'github.com')).toBe(true)
  })
  test('rejects lookalikes', () => {
    expect(senderMatchesDomain('github.com.evil.io', 'github.com')).toBe(false)
    expect(senderMatchesDomain('evilgithub.com', 'github.com')).toBe(false)
    expect(senderMatchesDomain('github.co', 'github.com')).toBe(false)
  })
})

describe('extractVerificationCode', () => {
  test('finds one code', () => {
    expect(
      extractVerificationCode(['Your GitHub verification code is 482913.']),
    ).toEqual({ kind: 'one', code: '482913' })
  })
  test('finds a code given before the keyword', () => {
    expect(extractVerificationCode(['731904 is your login code'])).toEqual({
      kind: 'one',
      code: '731904',
    })
  })
  test('finds grouped and alphanumeric codes', () => {
    expect(extractVerificationCode(['Your code: 123 456'])).toEqual({
      kind: 'one',
      code: '123456',
    })
    expect(extractVerificationCode(['Verification code: K7Q2ZP'])).toEqual({
      kind: 'one',
      code: 'K7Q2ZP',
    })
  })
  test('the same code in subject and body counts once', () => {
    expect(
      extractVerificationCode(['Code 482913', 'Your code is 482913']),
    ).toEqual({ kind: 'one', code: '482913' })
  })
  test('returns none without a code', () => {
    expect(
      extractVerificationCode(['Welcome to GitHub, verify your email']),
    ).toEqual({ kind: 'none' })
    expect(extractVerificationCode(['Order 554433 has shipped'])).toEqual({
      kind: 'none',
    })
  })
  test('two different codes are ambiguous', () => {
    expect(
      extractVerificationCode(['Your code is 111222', 'Your code is 333444']),
    ).toEqual({ kind: 'ambiguous' })
  })
  test('ignores years, phone numbers and prices', () => {
    expect(
      extractVerificationCode([
        'Your verification code is 482913. Copyright 2026. Call +1 415 555 0134 or 555-123-4567. Price $1999 or 1,250.00 USD.',
      ]),
    ).toEqual({ kind: 'one', code: '482913' })
    expect(
      extractVerificationCode(['Verification help: call 415 555 0134']),
    ).toEqual({ kind: 'none' })
  })
  test('ignores numbers inside links and addresses', () => {
    expect(
      extractVerificationCode([
        'Code 482913 https://example.com/verify?token=998877 user123456@example.com',
      ]),
    ).toEqual({ kind: 'one', code: '482913' })
  })
})

describe('mail helpers', () => {
  const now = Date.parse('2026-12-25T12:00:00Z')
  test('freshness window is five minutes', () => {
    expect(isFresh(now - 4 * 60_000, now)).toBe(true)
    expect(isFresh(now - 6 * 60_000, now)).toBe(false)
    expect(isFresh(now + 10 * 60_000, now)).toBe(false)
  })
  test('query filters by sender domain and time', () => {
    expect(buildGmailQuery('github.com', now)).toBe(
      `from:github.com after:${Math.floor((now - 300_000) / 1000)}`,
    )
  })
  test('parses tab urls from JSON and bullet formats', () => {
    expect(
      parseTabUrl(
        JSON.stringify({
          availableTabs: [{ tabId: 7, title: 'x', url: 'https://a.com/' }],
        }),
        7,
      ),
    ).toBe('https://a.com/')
    expect(
      parseTabUrl('Tabs:\n  • tabId 9: "Sign in" (https://b.com/login)', 9),
    ).toBe('https://b.com/login')
    expect(parseTabUrl('{"availableTabs":[]}', 1)).toBeNull()
  })
})
