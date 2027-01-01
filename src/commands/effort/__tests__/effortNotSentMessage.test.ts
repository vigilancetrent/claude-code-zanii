import { describe, expect, test } from 'bun:test'
import { effortNotSentMessage } from '../effort.js'

describe('effortNotSentMessage', () => {
  test('says nothing for a model that takes effort', () => {
    expect(effortNotSentMessage('qwen4', true)).toBeUndefined()
  })

  test('names the model and says the stored level is unchanged', () => {
    const message = effortNotSentMessage('grok-4', false)
    expect(message).toContain('grok-4')
    expect(message).toContain('not sent')
    expect(message).toContain('was not changed')
    expect(message).not.toContain('Set effort level')
  })
})
