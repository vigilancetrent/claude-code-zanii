import { expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { searchSessions } from '../searchSessions.js'

const line = (type: string, content: unknown, extra = {}) =>
  JSON.stringify({
    type,
    timestamp: '2026-12-01T10:00:00Z',
    message: { content },
    ...extra,
  })

test('finds the best matching chats and skips noise', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chats-'))
  writeFileSync(
    join(folder, 'one.jsonl'),
    [
      line('user', 'How do I fix the login timeout?'),
      line('assistant', [
        { type: 'text', text: 'The login timeout came from the proxy.' },
        { type: 'tool_use', name: 'Bash', input: { command: 'login timeout' } },
      ]),
      'not json login',
    ].join('\n'),
  )
  writeFileSync(
    join(folder, 'two.jsonl'),
    line('user', 'login timeout', { isMeta: true }),
  )
  writeFileSync(join(folder, 'three.jsonl'), line('user', 'the login page'))
  writeFileSync(join(folder, 'now.jsonl'), line('user', 'login timeout'))

  const found = await searchSessions(folder, 'login timeout proxy', 5, 'now')
  expect(found.map(match => match.session)).toEqual(['one', 'three'])
  expect(found[0]).toMatchObject({ role: 'assistant', date: '2026-12-01' })
  expect(await searchSessions(join(folder, 'none'), 'login', 5, '')).toEqual([])
})
