import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathsShownByCat, rememberFilesShownByCat } from '../filesShownByCat.js'

describe('pathsShownByCat', () => {
  test('finds files that are printed whole', () => {
    expect(pathsShownByCat('ls src && cat src/a.ts "b c.ts"')).toEqual([
      'src/a.ts',
      'b c.ts',
    ])
  })

  test('ignores anything that changes or hides the output', () => {
    for (const command of [
      'cat a.ts | head -5',
      'cat a.ts > b.ts',
      'cat -n a.ts',
      'cat $FILE',
      "cat > a.ts <<'E'\nx\nE",
      'echo cat a.ts',
    ])
      expect(pathsShownByCat(command)).toEqual([])
  })
})

test('a file counts as read only when all of it was shown', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cat-'))
  writeFileSync(join(folder, 'a.ts'), 'one\r\ntwo\r\n')
  writeFileSync(join(folder, 'b.ts'), 'three\nfour\n')
  const state = new Map()
  await rememberFilesShownByCat(
    'cat a.ts b.ts',
    'one\ntwo\nthree\n',
    state as never,
    folder,
  )
  expect([...state.keys()]).toEqual([join(folder, 'a.ts')])
  expect(state.get(join(folder, 'a.ts')).content).toBe('one\ntwo\n')
})
