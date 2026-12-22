import { describe, expect, test } from 'bun:test'
import { withoutQuery } from '../../chrome-extension/lib/address.js'

describe('withoutQuery', () => {
  test('keeps the site and path, drops the query and the fragment', () => {
    expect(
      withoutQuery(
        'https://mail.example.com/mail/u/0/?token=abc#inbox/secret-id',
      ),
    ).toBe('https://mail.example.com/mail/u/0/')
    expect(withoutQuery('http://127.0.0.1:8791/index.html')).toBe(
      'http://127.0.0.1:8791/index.html',
    )
    expect(withoutQuery('')).toBe('a page')
  })
})
