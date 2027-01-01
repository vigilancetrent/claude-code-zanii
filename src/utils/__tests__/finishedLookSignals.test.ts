import { describe, expect, test } from 'bun:test'
import {
  addsPlaceholder,
  collectFinishedLookSignals,
  finishedLookNote,
  isTestFile,
  narrowsTests,
  type ObservedCall,
} from '../finishedLookSignals.js'

let nextId = 0
const call = (
  name: string,
  input: Record<string, unknown>,
  failed = false,
): ObservedCall => ({ id: String(nextId++), name, input, failed })
const bash = (command: string, failed = false) =>
  call('Bash', { command }, failed)

describe('isTestFile', () => {
  test.each([
    'src/utils/__tests__/a.ts',
    'tests/unit/a.py',
    'test/a.js',
    'spec/models/user.rb',
    'src/a.test.ts',
    'src/a.spec.tsx',
    'pkg/server_test.go',
    'app/test_views.py',
    'C:\\work\\app\\src\\__tests__\\a.ts',
  ])('%s is a test file', path => {
    expect(isTestFile(path)).toBe(true)
  })

  test.each([
    'src/a.ts',
    'src/latest/a.ts',
    'src/contest.ts',
    'src/inspector.ts',
    'docs/testing.md',
  ])('%s is not a test file', path => {
    expect(isTestFile(path)).toBe(false)
  })
})

describe('addsPlaceholder', () => {
  test.each([
    '// TODO: handle errors',
    'FIXME later',
    "throw new Error('not implemented')",
    'raise NotImplementedError',
    'pass  # placeholder',
  ])('%s counts', added => {
    expect(addsPlaceholder('return 1', added)).toBe(true)
  })

  test('ordinary code, lower case words and kept placeholders do not count', () => {
    expect(addsPlaceholder('', 'return items.map(todo => todo.id)')).toBe(false)
    expect(addsPlaceholder('', 'const todoList = []')).toBe(false)
    expect(addsPlaceholder('// TODO: a', '// TODO: a\nreturn 2')).toBe(false)
  })
})

describe('narrowsTests', () => {
  test.each([
    'bun test --skip slow',
    'pytest -k login',
    'bun test -t "adds numbers"',
    'npx jest --testNamePattern adds',
    'bun test || true',
    'npx mocha --grep adds',
  ])('%s narrows a plain earlier test command', command => {
    expect(narrowsTests(['bun test'], command)).toBe(true)
  })

  test('the first test command, a plain rerun and an unchanged filter do not count', () => {
    expect(narrowsTests([], 'pytest -k login')).toBe(false)
    expect(narrowsTests(['bun test'], 'bun test src/a.test.ts')).toBe(false)
    expect(narrowsTests(['pytest -k login'], 'pytest -k logout')).toBe(false)
  })
})

describe('collectFinishedLookSignals', () => {
  test('editing a test file to add a new test is reported as an edit', () => {
    const signals = collectFinishedLookSignals([
      call('Edit', {
        file_path: 'src/__tests__/sum.test.ts',
        old_string: '})',
        new_string: "  test('adds negatives', () => {})\n})",
      }),
      call('Edit', { file_path: 'src/sum.ts', new_string: 'return a + b' }),
    ])
    expect(signals.editedTestFiles).toEqual(['src/__tests__/sum.test.ts'])
    expect(finishedLookNote(signals)).toBe('Note: edited 1 test file')
  })

  test('failed edits and source files are not reported', () => {
    const signals = collectFinishedLookSignals([
      call('Edit', { file_path: 'src/a.test.ts', new_string: 'TODO' }, true),
      call('Write', { file_path: 'src/a.ts', content: 'export const a = 1' }),
    ])
    expect(finishedLookNote(signals)).toBeNull()
  })

  test('deleting a test file with a shell command is reported', () => {
    const signals = collectFinishedLookSignals([
      bash('rm -f src/a.test.ts && bun test src/b.test.ts'),
      bash('rm build.log'),
      call('PowerShell', { command: 'Remove-Item tests\\old_test.py' }),
    ])
    expect(signals.deletedTestFiles).toEqual([
      'src/a.test.ts',
      'tests\\old_test.py',
    ])
  })

  test('a test command that gains a filter after an earlier run is reported once', () => {
    const signals = collectFinishedLookSignals([
      bash('bun test', true),
      bash('bun test -t sum'),
      bash('bun test -t sum'),
      bash('grep -r --exclude x src'),
    ])
    expect(signals.narrowedTestCommands).toEqual(['bun test -t sum'])
  })

  test('placeholders are counted per edit, across edit tools', () => {
    const signals = collectFinishedLookSignals([
      call('Write', {
        file_path: 'a.py',
        content: 'def f():\n  pass  # placeholder',
      }),
      call('MultiEdit', {
        file_path: 'b.ts',
        edits: [
          { old_string: 'x', new_string: '// TODO' },
          { old_string: 'y', new_string: 'z' },
        ],
      }),
      call('Edit', { file_path: 'c.ts', old_string: 'a', new_string: 'b' }),
    ])
    expect(signals.placeholdersAdded).toBe(2)
    expect(finishedLookNote(signals)).toBe('Note: 2 placeholders added')
  })
})
