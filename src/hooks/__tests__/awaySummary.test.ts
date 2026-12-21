import { expect, test } from 'bun:test'
import type { Message } from '../../types/message.js'
import { needsAwaySummary } from '../useAwaySummary.js'

const user = { type: 'user' } as Message
const summary = {
  type: 'system',
  subtype: 'away_summary',
} as unknown as Message

test('a recap needs a user turn that has not been summed up yet', () => {
  expect(needsAwaySummary([])).toBe(false)
  expect(needsAwaySummary([{ type: 'user', isMeta: true } as Message])).toBe(
    false,
  )
  expect(needsAwaySummary([user])).toBe(true)
  expect(needsAwaySummary([user, summary])).toBe(false)
  expect(needsAwaySummary([user, summary, user])).toBe(true)
})
