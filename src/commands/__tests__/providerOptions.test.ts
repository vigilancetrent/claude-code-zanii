import { expect, test } from 'bun:test'
import { readServerOptions } from '../provider.js'

test('server options are read from the command', () => {
  expect(
    readServerOptions([
      'qwen4',
      'key=a=b',
      'parallel=1',
      'temp=0.6',
      'thinking=off',
    ]),
  ).toEqual({
    model: 'qwen4',
    apiKey: 'a=b',
    maxParallel: 1,
    temperature: 0.6,
    thinking: 'off',
  })
  for (const wrong of [
    'parallel=0',
    'temp=9',
    'temp=',
    'thinking=maybe',
    'x=1',
  ])
    expect(readServerOptions([wrong])).toContain('Not understood')
})
