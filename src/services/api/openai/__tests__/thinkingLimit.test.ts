import { describe, expect, test } from 'bun:test'
import { createThinkingLimit, ThinkingTooLongError } from '../thinkingLimit.js'

const thinking = (text: string) => ({
  type: 'content_block_delta',
  delta: { type: 'thinking_delta', thinking: text },
})
const starts = (type: string) => ({
  type: 'content_block_start',
  content_block: { type },
})

describe('the thinking limit', () => {
  test('stops a reply that only thinks', () => {
    const check = createThinkingLimit(true, 10)
    check(starts('thinking'))
    check(thinking('12345'))
    expect(() => check(thinking('123456'))).toThrow(ThinkingTooLongError)
  })

  test('leaves a reply alone once an answer or a tool call has started', () => {
    const check = createThinkingLimit(true, 10)
    check(thinking('12345'))
    check(starts('tool_use'))
    expect(() => check(thinking('x'.repeat(50)))).not.toThrow()
  })

  test('does nothing for models that cannot turn thinking off', () => {
    const check = createThinkingLimit(false, 1)
    expect(() => check(thinking('123'))).not.toThrow()
  })
})
