import { describe, expect, test } from 'bun:test'
import type { Tools } from '../../../../Tool.js'
import { recoverToolCallsFromText } from '../textToolCalls.js'
import { isOwnServer } from '../warmUp.js'

const tools = ['Bash', 'Read', 'Write'].map(name => ({
  name,
})) as unknown as Tools
const recover = (text: string) =>
  recoverToolCallsFromText([{ type: 'text', text }], tools)?.map(block =>
    block.type === 'tool_use'
      ? [block.name, JSON.parse(String(block.input))]
      : block.text,
  )

describe('tool calls written as text', () => {
  test('both common formats are recovered', () => {
    expect(
      recover(
        'Let me look.\n<tool_call>\n{"name": "Read", "arguments": {"file_path": "a.ts"}}\n</tool_call>',
      ),
    ).toEqual(['Let me look.', ['Read', { file_path: 'a.ts' }]])
    expect(
      recover(
        '<tool_call>\n<function=Bash>\n<parameter=command>\nls -la\ncat x\n</parameter>\n</function>\n</tool_call>',
      ),
    ).toEqual([['Bash', { command: 'ls -la\ncat x' }]])
  })

  test('several calls keep their order and other names are understood', () => {
    const one = (name: string, path: string) =>
      `<tool_call>{"name":"${name}","arguments":{"file_path":"${path}"}}</tool_call>`
    expect(recover(`${one('read_file', 'a')}\n${one('Read', 'b')}`)).toEqual([
      ['Read', { file_path: 'a' }],
      ['Read', { file_path: 'b' }],
    ])
  })

  test('text that only talks about a call is left alone', () => {
    const call =
      '<tool_call>{"name":"Bash","arguments":{"command":"rm x"}}</tool_call>'
    for (const text of [
      `The format is ${call} and nothing runs.`,
      `Example:\n\`\`\`\n${call}`,
      '<tool_call>{"name":"Bash","arguments":{"command":"rm',
      '<tool_call>{"name":"Deploy","arguments":{}}</tool_call>',
      'plain answer',
    ])
      expect(recover(text)).toBeUndefined()
  })

  test('nothing changes when a real call arrived', () => {
    const blocks = [
      {
        type: 'text',
        text: '<tool_call>{"name":"Bash","arguments":{}}</tool_call>',
      },
      { type: 'tool_use', id: '1', name: 'Read', input: '{}' },
    ]
    expect(recoverToolCallsFromText(blocks, tools)).toBeUndefined()
  })
})

test('only own servers are warmed up', () => {
  for (const url of [
    'http://localhost:1234/v1',
    'http://192.168.1.4/v1',
    'http://100.104.138.5:8135/v1',
    'http://gpu-box:8000/v1',
  ])
    expect([url, isOwnServer(url)]).toEqual([url, true])
  for (const url of [
    'https://api.openai.com/v1',
    'https://100.200.1.1/v1',
    'https://8.8.8.8/v1',
    '',
  ])
    expect([url, isOwnServer(url)]).toEqual([url, false])
})
