import { describe, expect, test } from 'bun:test'
import { describeToolParams } from '../toolSignature.js'

describe('describeToolParams', () => {
  test('lists parameter names, types and which are optional', () => {
    const line = describeToolParams({
      name: 'form_input',
      inputJSONSchema: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref. Second sentence.' },
          value: { type: ['string', 'boolean'] },
          mode: { type: 'string', enum: ['a', 'b'] },
          actions: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' } },
              required: ['name'],
            },
          },
        },
        required: ['ref', 'value'],
      },
    })
    expect(line).toBe(
      [
        'form_input: params {ref: string, value: string|boolean, mode?: "a"|"b", actions?: {name: string}[]}',
        '    ref: Element ref.',
      ].join('\n'),
    )
  })

  test('a tool without parameters says so', () => {
    expect(
      describeToolParams({
        name: 'tabs_create_mcp',
        inputJSONSchema: { type: 'object', properties: {} },
      }),
    ).toBe('tabs_create_mcp: params {}')
  })
})
