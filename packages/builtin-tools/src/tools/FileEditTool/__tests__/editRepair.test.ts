import { describe, expect, test } from 'bun:test'
import {
  INDENTATION_NOTE,
  LINE_NUMBERS_NOTE,
  matchEdit,
  matchNoteLine,
  stripLineNumbers,
} from '../editRepair.js'
import { applyEditToFile } from '../utils.js'

function applied(file: string, oldString: string, newString: string) {
  const matched = matchEdit(file, oldString, newString)
  if (!matched) return null
  return {
    note: matched.note,
    file: applyEditToFile(file, matched.oldString, matched.newString),
  }
}

describe('matchEdit without a repair', () => {
  test('text that is in the file is used as it is', () => {
    expect(matchEdit('a\n  b\n', '  b', '  c')).toEqual({
      oldString: '  b',
      newString: '  c',
    })
  })

  test('a file that really holds line-number-like text is matched as written', () => {
    const file = '1\talpha\n2\tbeta\nalpha\n'
    expect(matchEdit(file, '1\talpha', '1\tgamma')).toEqual({
      oldString: '1\talpha',
      newString: '1\tgamma',
    })
  })

  test('text that is nowhere in the file is not matched', () => {
    expect(matchEdit('a\nb\n', 'zzz', 'y')).toBeNull()
    expect(matchEdit('a\nb\n', '   ', 'y')).toBeNull()
  })
})

describe('line numbers copied from Read output', () => {
  const FILE = 'start()\nfoo()\nbar()\nend()\n'

  test('the number and tab prefix is removed from both strings', () => {
    expect(
      applied(FILE, '2\tfoo()\n3\tbar()', '2\tfoo()\n3\tbaz()\n4\tqux()'),
    ).toEqual({
      note: LINE_NUMBERS_NOTE,
      file: 'start()\nfoo()\nbaz()\nqux()\nend()\n',
    })
  })

  test('the padded arrow prefix is removed too', () => {
    expect(applied(FILE, '     2→foo()\n     3→bar()', 'both()')).toEqual({
      note: LINE_NUMBERS_NOTE,
      file: 'start()\nboth()\nend()\n',
    })
  })

  test('a new_string without prefixes is left alone', () => {
    expect(applied(FILE, '3\tbar()', '7 times')?.file).toBe(
      'start()\nfoo()\n7 times\nend()\n',
    )
  })

  test('two possible places are not guessed between', () => {
    expect(matchEdit('x = 1\ny\nx = 1\n', '1\tx = 1', '1\tx = 2')).toBeNull()
  })

  test('numbers that do not count up are not treated as line numbers', () => {
    expect(matchEdit(FILE, '2\tfoo()\n9\tbar()', 'x')).toBeNull()
    expect(stripLineNumbers('2\tfoo()\n9\tbar()', true)).toBeNull()
    expect(stripLineNumbers('2\tfoo()\n9\tbar()', false)).toBe('foo()\nbar()')
  })

  test('a column of bare numbers is not an edit target', () => {
    expect(matchEdit('a\n\n\nb\n', '2\n3', 'x')).toBeNull()
  })
})

describe('different leading whitespace', () => {
  test('spaces from the model are fitted to a file that uses tabs', () => {
    const file = 'function a() {\n\tif (x) {\n\t\treturn 1\n\t}\n}\n'
    expect(
      applied(
        file,
        '  if (x) {\n    return 1\n  }',
        '  if (x) {\n    log()\n    return 2\n  }',
      ),
    ).toEqual({
      note: INDENTATION_NOTE,
      file: 'function a() {\n\tif (x) {\n\t\tlog()\n\t\treturn 2\n\t}\n}\n',
    })
  })

  test('a deeper new line in a tab file gets one more tab', () => {
    const file = 'a {\n\tb()\n}\n'
    expect(
      applied(file, '    b()', '    if (c) {\n        b()\n    }')?.file,
    ).toBe('a {\n\tif (c) {\n\t\tb()\n\t}\n}\n')
  })

  test('a wrong indent depth is shifted to the depth in the file', () => {
    const file = 'class A:\n    def f(self):\n        return 1\n'
    expect(
      applied(
        file,
        'def f(self):\n    return 1',
        'def f(self):\n    if x:\n        return 2\n    return 1',
      )?.file,
    ).toBe(
      'class A:\n    def f(self):\n        if x:\n            return 2\n        return 1\n',
    )
  })

  test('tabs mixed with alignment spaces are copied from the file', () => {
    const file = 'x\n\t  foo(a,\n\t      b)\ny\n'
    expect(
      applied(file, '    foo(a,\n        b)', '    foo(a,\n        c)')?.file,
    ).toBe('x\n\t  foo(a,\n\t      c)\ny\n')
  })

  test('two blocks that match without indentation are not repaired', () => {
    const file = '  foo()\nx\n    foo()\n'
    expect(matchEdit(file, '      foo()', '      bar()')).toBeNull()
    expect(matchEdit(file, '\tfoo()\n\tx', '\tbar()')).not.toBeNull()
  })

  test('only whole lines match, never part of a line', () => {
    expect(matchEdit('  foo(1)\n', '    foo(', '    bar(')).toBeNull()
  })

  test('a block at the start and at the end of the file is replaced in place', () => {
    expect(applied('  a\n  b\nc\n', 'a\n b', 'x')?.file).toBe('  x\nc\n')
    expect(applied('c\n  a\n  b', '\ta\n\tb', '\tz')?.file).toBe('c\n  z')
  })

  test('an empty new_string removes the whole lines', () => {
    expect(applied('a\n  b\n  c\nd\n', 'b\nc', '')?.file).toBe('a\nd\n')
    expect(applied('a\n  b\n  c\nd\n', 'b\nc\n', '')?.file).toBe('a\nd\n')
  })

  test('a file with CRLF line ends is matched after it is read as LF', () => {
    const onDisk = 'if (a) {\r\n\tgo()\r\n}\r\n'
    const asRead = onDisk.replaceAll('\r\n', '\n')
    expect(applied(asRead, '  go()', '  stop()')?.file).toBe(
      'if (a) {\n\tstop()\n}\n',
    )
  })

  test('an old_string sent with CRLF line ends still finds its block', () => {
    expect(
      applied('x\n\ta()\n\tb()\ny\n', '  a()\r\n  b()', '  c()')?.file,
    ).toBe('x\n\tc()\ny\n')
  })

  test('the matched text is in the file exactly once', () => {
    const file = 'if (a) {\n    run()\n}\n'
    const matched = matchEdit(
      file,
      'if (a) {\n  run()\n}',
      'if (b) {\n  run()\n}',
    )
    expect(file.split(matched!.oldString).length - 1).toBe(1)
    expect(matched!.newString).toBe('if (b) {\n    run()\n}\n')
  })
})

describe('matchNoteLine', () => {
  test('says how the text was matched, in one line', () => {
    expect(matchNoteLine(`old_string ${INDENTATION_NOTE}`)).toBe(
      '\nNote: old_string matched with different indentation. Next time copy old_string exactly as it is in the file, without line numbers and with the same indentation.',
    )
    expect(matchNoteLine(undefined)).toBe('')
  })
})
