import { describe, expect, test } from 'bun:test'
import {
  contextOverflowErrorMessage,
  isPromptTooLongMessage,
} from '../errors.js'

const OVERFLOW_ERRORS = [
  "400 This model's maximum context length is 131072 tokens. However, you requested 140000 tokens",
  '400 litellm.ContextWindowExceededError: context_length_exceeded',
  'the request exceeds the available context size, try increasing it',
  'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).',
]

describe('contextOverflowErrorMessage', () => {
  test.each(
    OVERFLOW_ERRORS,
  )('turns a server overflow error into the message recovery looks for: %s', text => {
    const message = contextOverflowErrorMessage(new Error(text))
    expect(message).not.toBeNull()
    if (!message) return
    expect(isPromptTooLongMessage(message)).toBe(true)
    expect(message.errorDetails).toBe(text)
  })

  test('leaves other errors alone', () => {
    expect(
      contextOverflowErrorMessage(new Error('401 unauthorized')),
    ).toBeNull()
    expect(contextOverflowErrorMessage('connection refused')).toBeNull()
  })
})
