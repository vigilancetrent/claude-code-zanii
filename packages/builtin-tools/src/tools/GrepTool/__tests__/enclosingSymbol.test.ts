import { describe, expect, test } from 'bun:test'
import {
  addEnclosingSymbols,
  findEnclosing,
  foldKnownFiles,
  listDefinitions,
  splitMatchLine,
} from '../enclosingSymbol.js'

const SRC = `import x from 'y'

export async function load(id: string) {
  const row = await db.get(id)
  if (row) {
    return row.value
  }
}

class Store {
  save(item: Item): void {
    write(item)
  }
}

const top = 1
`.split('\n')

describe('findEnclosing', () => {
  test('finds the function around a nested line', () => {
    expect(findEnclosing(SRC, 6)?.text).toBe(
      'export async function load(id: string) {',
    )
  })

  test('finds a method inside a class', () => {
    expect(findEnclosing(SRC, 12)).toEqual({
      line: 11,
      text: 'save(item: Item): void {',
    })
  })

  test('a signature split over several lines still names the function', () => {
    const src = [
      'export function long(',
      '  a: string,',
      '): void {',
      '  run(a)',
      '}',
    ]
    expect(findEnclosing(src, 4)?.text).toBe('export function long(')
  })

  test('top-level lines have no enclosing symbol', () => {
    expect(findEnclosing(SRC, 16)).toBeUndefined()
  })
})

describe('addEnclosingSymbols', () => {
  test('adds one [in] line per symbol change and leaves other lines alone', async () => {
    const out = await addEnclosingSymbols(
      [
        'a.ts:4:  const row',
        'a.ts:6:    return row.value',
        'a.ts:12:    write(item)',
        'a.ts-5-ctx',
      ],
      async () => SRC,
    )
    expect(out).toEqual([
      'a.ts:3:[in] export async function load(id: string) {',
      'a.ts:4:  const row',
      'a.ts:6:    return row.value',
      'a.ts:11:[in] save(item: Item): void {',
      'a.ts:12:    write(item)',
      'a.ts-5-ctx',
    ])
  })

  test('Windows drive letters do not confuse the line number', async () => {
    const out = await addEnclosingSymbols(['C:\\r\\a.ts:6:x'], async () => SRC)
    expect(out[0]).toBe(
      'C:\\r\\a.ts:3:[in] export async function load(id: string) {',
    )
  })
})

test('the outline lists definitions with their lines', () => {
  expect(listDefinitions(SRC)).toEqual([
    '3:export async function load(id: string) {',
    '10:class Store {',
    '11:  save(item: Item): void {',
  ])
})

test('files that were already read are folded into one line', () => {
  expect(
    foldKnownFiles(
      ['C:\\r\\a.ts:3:x', 'C:\\r\\b.ts:1:y', 'C:\\r\\a.ts:9:z'],
      file => file.endsWith('a.ts'),
    ),
  ).toEqual([
    'C:\\r\\b.ts:1:y',
    'C:\\r\\a.ts: you have read this file, matches on lines 3, 9',
  ])
})

test('a Windows path is split after the file, not after the drive', () => {
  expect(splitMatchLine('C:\\r\\a.ts:3:x')).toEqual({
    file: 'C:\\r\\a.ts',
    rest: ':3:x',
  })
  expect(splitMatchLine('src/a.ts:3:x')?.file).toBe('src/a.ts')
})
