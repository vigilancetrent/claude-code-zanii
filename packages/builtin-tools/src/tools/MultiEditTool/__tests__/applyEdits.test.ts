import { describe, expect, test } from 'bun:test'
import { formatChangedLines } from '../../FileEditTool/changedLines.js'
import { applyEdits } from '../MultiEditTool.js'

const FILE = 'a = 1\nb = 2\nc = 1\n'

describe('applyEdits', () => {
  test('edits run in order, each on the result of the last', () => {
    expect(
      applyEdits(FILE, [
        { old_string: 'b = 2', new_string: 'b = $&3' },
        { old_string: 'b = $&3', new_string: 'b = 4' },
        { old_string: ' = 1', new_string: ' = 9', replace_all: true },
      ]),
    ).toEqual({ ok: true, content: 'a = 9\nb = 4\nc = 9\n', notes: [] })
  })

  test('an edit that needed a repair is applied and named in the notes', () => {
    expect(
      applyEdits('if (a) {\n\tb = 2\n}\n', [
        { old_string: '2\t\tb = 2', new_string: '2\t\tb = 3' },
        { old_string: '    b = 3', new_string: '    b = 4' },
      ]),
    ).toEqual({
      ok: true,
      content: 'if (a) {\n\tb = 4\n}\n',
      notes: [
        'edit 1 matched after removing line numbers',
        'edit 2 matched with different indentation',
      ],
    })
  })

  test('one bad edit changes nothing and says which one', () => {
    const missing = applyEdits(FILE, [
      { old_string: 'a = 1', new_string: 'a = 5' },
      { old_string: 'zzz', new_string: 'y' },
    ])
    expect(missing).toMatchObject({ ok: false })
    expect(JSON.stringify(missing)).toContain('Edit 2 of 2')
    const twice = applyEdits(FILE, [{ old_string: ' = 1', new_string: ' = 2' }])
    expect(JSON.stringify(twice)).toContain('appears 2 times')
  })
})

test('changed lines are shown with their new numbers', () => {
  expect(
    formatChangedLines([
      { newStart: 4, lines: [' x', '-old', '+new', '+more', ' y'] },
    ]),
  ).toBe('4\tx\n5\tnew\n6\tmore\n7\ty')
})
