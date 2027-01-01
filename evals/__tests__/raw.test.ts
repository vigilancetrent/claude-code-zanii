import { describe, expect, test } from 'bun:test'
import { buildRawMessages, parseFileBlocks } from '../raw'

const task = {
  id: 'sample',
  prompt: 'Fix the bug.',
  files: { 'src/a.ts': 'export const a = 1' },
  check: '',
}

describe('parseFileBlocks', () => {
  test('reads each complete file and ignores text around them', () => {
    const answer =
      'Here you go\n=== FILE: src/a.ts ===\nexport const a = 2\n=== END FILE ===\n\n=== FILE: b.md ===\nline 1\nline 2\n=== END FILE ===\nDone'
    expect(parseFileBlocks(answer)).toEqual({
      'src/a.ts': 'export const a = 2\n',
      'b.md': 'line 1\nline 2\n',
    })
  })

  test('refuses paths that leave the task folder', () => {
    const answer =
      '=== FILE: ../x.ts ===\n1\n=== END FILE ===\n=== FILE: /etc/x ===\n1\n=== END FILE ===\n=== FILE: C:\\x.ts ===\n1\n=== END FILE ==='
    expect(parseFileBlocks(answer)).toEqual({})
  })
})

describe('buildRawMessages', () => {
  test('the minimal style sends one user message with the request and files', () => {
    const messages = buildRawMessages(task, 'minimal')
    expect(messages).toHaveLength(1)
    expect(messages[0].content).toContain('Fix the bug.')
    expect(messages[0].content).toContain('=== FILE: src/a.ts ===')
  })

  test('the strong style adds a system message', () => {
    const messages = buildRawMessages(task, 'strong')
    expect(messages.map(message => message.role)).toEqual(['system', 'user'])
  })
})
