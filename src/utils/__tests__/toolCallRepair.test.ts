import { describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'
import type { Tools } from '../../Tool.js'
import { coerceToolInput } from '../toolInputCoercion.js'
import {
  renameToolParameters,
  resolveToolName,
  suggestToolNames,
} from '../toolNames.js'

const tools = [
  'Read',
  'Write',
  'Edit',
  'Bash',
  'Grep',
  'mcp__x__read_mail',
].map(name => ({ name })) as unknown as Tools

describe('tool names', () => {
  test('names from other tools and wrong case are understood', () => {
    expect(resolveToolName(tools, 'read_file')).toBe('Read')
    expect(resolveToolName(tools, 'run_shell_command')).toBe('Bash')
    expect(resolveToolName(tools, 'bash')).toBe('Bash')
    expect(resolveToolName(tools, 'Read')).toBe('Read')
    expect(resolveToolName(tools, 'deploy')).toBe('deploy')
  })

  test('a known name is not mapped to a tool that is not offered', () => {
    expect(resolveToolName([] as unknown as Tools, 'read_file')).toBe(
      'read_file',
    )
  })

  test('parameters are renamed only when nothing is overwritten', () => {
    expect(renameToolParameters('Read', { path: 'a' })).toEqual({
      file_path: 'a',
    })
    const both = { path: 'a', file_path: 'b' }
    expect(renameToolParameters('Read', both)).toBe(both)
    const grep = { path: 'src', pattern: 'x' }
    expect(renameToolParameters('Grep', grep)).toBe(grep)
  })

  test('an unknown tool gets suggestions', () => {
    expect(suggestToolNames(tools, 'mail_reader')).toContain(
      'mcp__x__read_mail',
    )
    expect(suggestToolNames(tools, 'zzz')).toContain('Read')
  })
})

describe('coerceToolInput', () => {
  const schema = z.strictObject({
    path: z.string(),
    limit: z.number().optional(),
    all: z.boolean().optional(),
    tags: z.array(z.string()).optional(),
  })

  test('text is converted to the wanted type', () => {
    expect(
      coerceToolInput(
        schema,
        { path: 'a', limit: '20', all: 'true', tags: '["x"]' },
        false,
      ),
    ).toEqual({ path: 'a', limit: 20, all: true, tags: ['x'] })
    expect(coerceToolInput(schema, { path: 'a', limit: null }, false)).toEqual({
      path: 'a',
    })
  })

  test('unclear values are not guessed', () => {
    expect(
      coerceToolInput(schema, { path: 'a', limit: 'many' }, false),
    ).toBeUndefined()
    expect(coerceToolInput(schema, { limit: '2' }, false)).toBeUndefined()
  })

  test('extra fields are dropped only where that cannot do harm', () => {
    const input = { path: 'a', append: true }
    expect(coerceToolInput(schema, input, false)).toBeUndefined()
    expect(coerceToolInput(schema, input, true)).toEqual({ path: 'a' })
    expect(input).toEqual({ path: 'a', append: true })
  })
})
