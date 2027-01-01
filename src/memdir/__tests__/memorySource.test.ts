import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  markToolSourcedIndex,
  markToolSourcedIndexLines,
  memorySourceOfContent,
  parseMemorySource,
  TOOL_SOURCE_MARKER,
  withToolSourceMarker,
} from '../memorySource'

function memoryFile(source: string | null): string {
  const sourceLine = source === null ? '' : `source: ${source}\n`
  return `---\nname: n\ndescription: d\ntype: project\n${sourceLine}---\n\nbody`
}

describe('parseMemorySource', () => {
  test('accepts the three known sources', () => {
    expect(parseMemorySource('user')).toBe('user')
    expect(parseMemorySource('assistant')).toBe('assistant')
    expect(parseMemorySource(' Tool ')).toBe('tool')
  })

  test('has no default for a missing or unknown value', () => {
    expect(parseMemorySource(undefined)).toBeUndefined()
    expect(parseMemorySource('web')).toBeUndefined()
    expect(parseMemorySource(3)).toBeUndefined()
  })
})

describe('memorySourceOfContent', () => {
  test('reads the source from frontmatter', () => {
    expect(memorySourceOfContent(memoryFile('tool'))).toBe('tool')
  })

  test('an older memory without the field has no source', () => {
    expect(memorySourceOfContent(memoryFile(null))).toBeUndefined()
    expect(memorySourceOfContent('no frontmatter')).toBeUndefined()
  })
})

describe('withToolSourceMarker', () => {
  test('marks a tool-sourced memory as unverified', () => {
    const header = withToolSourceMarker('Memory: a.md:', 'tool')
    expect(header).toContain(TOOL_SOURCE_MARKER)
    expect(header).toContain('Memory: a.md:')
  })

  test('leaves other memories as they were', () => {
    expect(withToolSourceMarker('Memory: a.md:', 'user')).toBe('Memory: a.md:')
    expect(withToolSourceMarker('Memory: a.md:', 'assistant')).toBe(
      'Memory: a.md:',
    )
    expect(withToolSourceMarker('Memory: a.md:', undefined)).toBe(
      'Memory: a.md:',
    )
  })
})

describe('markToolSourcedIndexLines', () => {
  const index = '# Index\n- [A](a.md) — from a page\n- [B](b.md) — user said'
  const sourceOf = (target: string) =>
    target === 'a.md' ? ('tool' as const) : ('user' as const)

  test('marks only the lines that link to a tool-sourced memory', () => {
    const lines = markToolSourcedIndexLines(index, sourceOf).split('\n')
    expect(lines[0]).toBe('# Index')
    expect(lines[1]).toBe(
      '- [A](a.md) — from a page (from a tool result, unverified)',
    )
    expect(lines[2]).toBe('- [B](b.md) — user said')
  })

  test('does not mark a line twice', () => {
    const once = markToolSourcedIndexLines(index, sourceOf)
    expect(markToolSourcedIndexLines(once, sourceOf)).toBe(once)
  })
})

describe('markToolSourcedIndex', () => {
  let memoryDir: string

  beforeAll(async () => {
    memoryDir = await mkdtemp(join(tmpdir(), 'ccz-memory-source-'))
    await writeFile(join(memoryDir, 'a.md'), memoryFile('tool'))
    await writeFile(join(memoryDir, 'old.md'), memoryFile(null))
  })

  afterAll(async () => {
    await rm(memoryDir, { recursive: true, force: true })
  })

  test('reads the source of each linked file from disk', () => {
    const marked = markToolSourcedIndex(
      '- [A](a.md) — x\n- [Old](old.md) — y\n- [Gone](gone.md) — z',
      memoryDir,
    )
    expect(marked.split('\n')).toEqual([
      '- [A](a.md) — x (from a tool result, unverified)',
      '- [Old](old.md) — y',
      '- [Gone](gone.md) — z',
    ])
  })

  test('ignores a link that points outside the memory folder', () => {
    const line = '- [Out](../outside.md) — x'
    expect(markToolSourcedIndex(line, memoryDir)).toBe(line)
  })
})
