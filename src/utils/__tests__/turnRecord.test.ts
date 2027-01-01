import { describe, expect, test } from 'bun:test'
import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import {
  buildTurnRecord,
  findCheckCommand,
  MAX_LISTED_FILES,
  messagesOfLastTurn,
  turnRecordFileLine,
  turnRecordHeadline,
} from '../turnRecord.js'

const PROJECT_ROOT =
  process.platform === 'win32' ? 'C:\\work\\app' : '/work/app'
const inProject = (name: string): string =>
  process.platform === 'win32'
    ? `${PROJECT_ROOT}\\src\\${name}`
    : `${PROJECT_ROOT}/src/${name}`

function use(id: string, name: string, input: Record<string, unknown>) {
  return {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  }
}

function result(id: string, isError = false, toolUseResult: unknown = {}) {
  return {
    type: 'user',
    toolUseResult,
    message: {
      content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }],
    },
  }
}

const patchOf = (...lines: string[]) => ({ structuredPatch: [{ lines }] })
const edit = (id: string, name = 'a.ts') =>
  use(id, 'Edit', { file_path: inProject(name) })
const bash = (id: string, command: string) => use(id, 'Bash', { command })
const record = (messages: unknown[]) =>
  buildTurnRecord(
    messages as Parameters<typeof buildTurnRecord>[0],
    PROJECT_ROOT,
  )

describe('buildTurnRecord', () => {
  test('an edit followed by a passing test is checked', () => {
    const built = record([
      edit('1'),
      result('1', false, patchOf(' same', '+new', '+newer', '-old')),
      bash('2', 'bun test src/a.test.ts'),
      result('2'),
    ])
    expect(built?.verdict).toBe('checked')
    expect(built?.files).toEqual([{ path: 'src/a.ts', added: 2, removed: 1 }])
    expect(built?.lastCheck).toEqual({
      command: 'bun test src/a.test.ts',
      outcome: 'passed',
    })
    expect(turnRecordHeadline(built!)).toBe(
      'Changed 1 file (+2 -1) \u00B7 ran 1 command \u00B7 last check: bun test src/a.test.ts passed',
    )
  })

  test('a passing test that ran before the last edit leaves it unchecked', () => {
    const built = record([
      bash('1', 'bun test'),
      result('1'),
      edit('2'),
      result('2'),
    ])
    expect(built?.verdict).toBe('unchecked')
    expect(built?.lastCheck?.outcome).toBe('passed')
  })

  test('a failing check gives failed and is counted as a failed command', () => {
    const built = record([
      edit('1'),
      result('1'),
      bash('2', 'cd app && bunx tsc --noEmit -p .'),
      result('2', true),
    ])
    expect(built?.verdict).toBe('failed')
    expect(built?.failedCommandCount).toBe(1)
    expect(built?.lastCheck?.command).toBe('bunx tsc --noEmit -p .')
  })

  test('a failed edit is not counted as a change', () => {
    const built = record([
      edit('1'),
      result('1', true),
      bash('2', 'ls'),
      result('2'),
    ])
    expect(built?.fileCount).toBe(0)
    expect(built?.verdict).toBeUndefined()
    expect(turnRecordHeadline(built!)).toBe('Ran 1 command')
  })

  test('calls wrapped in ExecuteExtraTool are seen', () => {
    const built = record([
      use('1', EXECUTE_TOOL_NAME, {
        tool_name: 'Write',
        params: { file_path: inProject('b.ts') },
      }),
      result('1'),
      use('2', EXECUTE_TOOL_NAME, {
        tool_name: 'PowerShell',
        params: { command: 'cargo test' },
      }),
      result('2'),
    ])
    expect(built?.files).toEqual([{ path: 'src/b.ts' }])
    expect(built?.commandCount).toBe(1)
    expect(built?.verdict).toBe('checked')
  })

  test('a check hidden behind || true is run but not passed', () => {
    const built = record([
      edit('1'),
      result('1'),
      bash('2', 'bun test || true'),
      result('2'),
    ])
    expect(built?.commandCount).toBe(1)
    expect(built?.lastCheck?.outcome).toBe('unknown')
    expect(built?.verdict).toBe('unchecked')
  })

  test('a check piped into another program or sent to the background is not passed', () => {
    for (const input of [
      { command: 'bun test 2>&1 | tail -5' },
      { command: 'bun test', run_in_background: true },
    ]) {
      const built = record([
        edit('1'),
        result('1'),
        use('2', 'Bash', input),
        result('2'),
      ])
      expect(built?.verdict).toBe('unchecked')
    }
    const withPipefail = record([
      edit('1'),
      result('1'),
      bash('2', 'set -o pipefail; bun test | tail -5'),
      result('2'),
    ])
    expect(withPipefail?.verdict).toBe('checked')
  })

  test('no file changes and no commands returns nothing', () => {
    expect(record([])).toBeNull()
    expect(
      record([use('1', 'Read', { file_path: inProject('a.ts') }), result('1')]),
    ).toBeNull()
  })

  test('many files are cut to the limit with a count of the rest', () => {
    const total = MAX_LISTED_FILES + 3
    const messages = Array.from({ length: total }, (_, index) => [
      edit(`${index}`, `file${index}.ts`),
      result(`${index}`, false, patchOf('+line')),
    ]).flat()
    const built = record(messages)
    expect(built?.files).toHaveLength(MAX_LISTED_FILES)
    expect(built?.fileCount).toBe(total)
    expect(built?.hiddenFileCount).toBe(3)
    expect(built?.linesAdded).toBe(total)
  })

  test('a new file counts every line and a file outside the project keeps its path', () => {
    const outside =
      process.platform === 'win32' ? 'D:\\other\\x.ts' : '/other/x.ts'
    const built = record([
      use('1', 'Write', { file_path: inProject('new.ts') }),
      result('1', false, {
        type: 'create',
        content: 'one\ntwo\nthree',
        structuredPatch: [],
      }),
      use('2', 'Write', { file_path: outside }),
      result('2'),
    ])
    expect(built?.files).toEqual([
      { path: 'src/new.ts', added: 3, removed: 0 },
      { path: outside.replaceAll('\\', '/') },
    ])
    expect(turnRecordFileLine(built!.files[0]!)).toBe('src/new.ts (+3 -0)')
    expect(turnRecordFileLine(built!.files[1]!)).toBe(
      outside.replaceAll('\\', '/'),
    )
  })

  test('two edits to one file add up, and an edit without counts hides them', () => {
    const built = record([
      edit('1'),
      result('1', false, patchOf('+a')),
      edit('2'),
      result('2', false, patchOf('+b', '-c')),
      edit('3', 'other.ts'),
      result('3', false, patchOf('+a')),
      edit('4', 'other.ts'),
      result('4'),
    ])
    expect(built?.files).toEqual([
      { path: 'src/a.ts', added: 2, removed: 1 },
      { path: 'src/other.ts' },
    ])
  })
})

describe('findCheckCommand', () => {
  test('recognises test, build, lint and type check commands', () => {
    for (const command of [
      'bun test',
      'npm run build',
      'bun run lint:fix',
      'npx tsc --noEmit',
      'python -m pytest -q',
      'cargo test',
      'go test ./...',
      'CI=1 bun run precheck',
    ])
      expect(findCheckCommand(command)).not.toBeNull()
  })

  test('does not treat reading or searching as a check', () => {
    for (const command of [
      'grep -rn test src',
      'cat build/output.txt',
      'git commit -m "build: release"',
      'test -f package.json',
      'npm ci',
      'ls',
    ])
      expect(findCheckCommand(command)).toBeNull()
  })
})

describe('messagesOfLastTurn', () => {
  test('returns the messages after the last prompt typed by the user', () => {
    const prompt = { type: 'user', message: { content: 'do it' } }
    const earlier = [prompt, edit('1'), result('1')]
    const latest = [bash('2', 'bun test'), result('2')]
    expect(messagesOfLastTurn([...earlier, prompt, ...latest])).toEqual(latest)
  })
})

describe('turn record note', () => {
  test('names edited test files and added placeholders', () => {
    const built = record([
      use('1', 'Edit', {
        file_path: inProject('a.test.ts'),
        new_string: "test('new case', () => {})",
      }),
      result('1'),
      use('2', 'Write', {
        file_path: inProject('b.ts'),
        content: "throw new Error('not implemented')",
      }),
      result('2'),
    ])
    expect(built?.note).toBe('Note: edited 1 test file, 1 placeholder added')
  })

  test('is absent for ordinary work', () => {
    const built = record([
      edit('1'),
      result('1'),
      bash('2', 'bun test'),
      result('2'),
    ])
    expect(built).not.toHaveProperty('note')
  })
})
