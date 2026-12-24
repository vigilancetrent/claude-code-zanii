import { describe, expect, test } from 'bun:test'
import { outputSchema } from '../MCPTool.js'

describe('MCPTool outputSchema', () => {
  test('accepts a plain string result', () => {
    expect(outputSchema().safeParse('done').success).toBe(true)
  })

  test('accepts content block results so they render in the transcript', () => {
    expect(
      outputSchema().safeParse([{ type: 'text', text: 'hello' }]).success,
    ).toBe(true)
  })
})
