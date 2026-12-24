import { describe, expect, test } from 'bun:test'
import { normalizeEmail, unwrapResult } from '../mcpSources.js'
import { extractVerificationCode } from '../verificationCode.js'

function base64Url(text: string): string {
  return Buffer.from(text, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

const receivedAt = Date.UTC(2026, 11, 25, 1, 0, 0)

const vaultMessage = {
  result: {
    id: 'm1',
    threadId: 't1',
    labelIds: ['INBOX'],
    snippet: 'Use this code to sign in',
    internalDate: String(receivedAt),
    payload: {
      mimeType: 'multipart/alternative',
      headers: [
        { name: 'From', value: 'GitHub <noreply@github.com>' },
        { name: 'Subject', value: 'Your GitHub launch code' },
      ],
      body: { size: 0 },
      parts: [
        {
          mimeType: 'text/plain',
          body: { data: base64Url('Your verification code is 482913.') },
        },
        {
          mimeType: 'text/html',
          body: {
            data: base64Url('<p>Your verification code is <b>482913</b></p>'),
          },
        },
      ],
    },
  },
  execution_id: 'e1',
}

describe('Gmail messages in the vault format', () => {
  test('unwraps the result envelope and treats an error reply as empty', () => {
    expect(unwrapResult({ result: { messages: [] } })).toEqual({ messages: [] })
    expect(unwrapResult({ error: 'Connection not found' })).toBeNull()
  })

  test('reads sender, date and the decoded multipart body', () => {
    const email = normalizeEmail(unwrapResult(vaultMessage))
    expect(email.from).toBe('GitHub <noreply@github.com>')
    expect(email.receivedAtMs).toBe(receivedAt)
    expect(email.texts.join(' ')).toContain('Your verification code is 482913')
  })

  test('the decoded body yields exactly one code', () => {
    const email = normalizeEmail(unwrapResult(vaultMessage))
    expect(extractVerificationCode(email.texts)).toEqual({
      kind: 'one',
      code: '482913',
    })
  })
})
