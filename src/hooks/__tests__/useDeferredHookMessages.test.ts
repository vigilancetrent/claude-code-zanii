import { describe, expect, mock, test } from 'bun:test'
import { logMock } from '../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)

const { settleHookMessages } = await import('../useDeferredHookMessages.js')

describe('settleHookMessages', () => {
  test('resolves to no messages when SessionStart hooks fail', async () => {
    const failing = Promise.reject(new Error('hook crashed'))
    await expect(settleHookMessages(failing)).resolves.toEqual([])
  })

  test('passes hook messages through', async () => {
    const messages = [{ type: 'attachment' }] as never
    await expect(settleHookMessages(Promise.resolve(messages))).resolves.toBe(
      messages,
    )
  })
})
