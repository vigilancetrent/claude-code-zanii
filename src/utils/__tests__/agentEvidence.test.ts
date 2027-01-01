import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import { describe, expect, test } from 'bun:test'
import {
  collectEvidence,
  evidenceNote,
  unfinishedWorkReminder,
} from '../agentEvidence.js'

function use(id: string, name: string, input: Record<string, unknown>) {
  return {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  }
}

function result(id: string, isError = false) {
  return {
    type: 'user',
    message: {
      content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }],
    },
  }
}

const editThenFailingTest = [
  use('1', 'Edit', { file_path: 'src/a.ts' }),
  result('1'),
  use('2', 'Bash', { command: 'bun test' }),
  result('2', true),
]

describe('agent evidence', () => {
  test('lists edited files and commands, and marks the ones that failed', () => {
    const evidence = collectEvidence([
      ...editThenFailingTest,
      use('3', 'Write', { file_path: 'src/b.ts' }),
      result('3', true),
    ])
    expect(evidence.editedFiles).toEqual(['src/a.ts'])
    expect(evidence.commands).toEqual([{ command: 'bun test', failed: true }])
    const note = evidenceNote(evidence, 'I fixed the bug.')
    expect(note).toContain('Files edited (1): src/a.ts')
    expect(note).toContain('`bun test` FAILED')
    expect(note?.trim()).toStartWith('<agent-evidence>')
  })

  test('warns when the report claims passing checks that never ran or failed', () => {
    const nothingRan = evidenceNote(collectEvidence([]), 'All tests pass now.')
    expect(nothingRan).toContain('ran no commands')
    const failed = evidenceNote(
      collectEvidence(editThenFailingTest),
      'The build is green and tests passed.',
    )
    expect(failed).toContain('at least one command failed')
    const noEdits = evidenceNote(
      collectEvidence([]),
      'I have fixed the parser.',
    )
    expect(noEdits).toContain('edited no files')
  })

  test('a sentence that only describes a check is not a claim', () => {
    const descriptions = [
      'The widget test only passes with NODE_ENV=test.',
      'The build is green when the cache is warm.',
      'Tests should pass once the fixture is added.',
    ]
    for (const report of descriptions)
      expect(evidenceNote(collectEvidence([]), report)).toBeNull()
  })

  test('a read-only report with no claims gets no note', () => {
    const research = [use('1', 'Grep', { pattern: 'x' }), result('1')]
    expect(
      evidenceNote(collectEvidence(research), 'The parser lives in src/a.ts.'),
    ).toBeNull()
  })

  test('an agent that stops after a failing command is sent back once', () => {
    expect(unfinishedWorkReminder(editThenFailingTest)).toContain('bun test')
    const fixed = [
      ...editThenFailingTest,
      use('3', 'Bash', { command: 'bun test' }),
      result('3'),
    ]
    expect(unfinishedWorkReminder(fixed)).toBeNull()
    const failedBeforeEditing = [
      use('1', 'Bash', { command: 'bun test' }),
      result('1', true),
      use('2', 'Edit', { file_path: 'src/a.ts' }),
      result('2'),
    ]
    expect(unfinishedWorkReminder(failedBeforeEditing)).toContain('bun test')
    const readOnly = [
      use('1', 'Bash', { command: 'ls nope' }),
      result('1', true),
    ]
    expect(unfinishedWorkReminder(readOnly)).toBeNull()
  })
})

describe('calls made through ExecuteExtraTool', () => {
  const wrapped = [
    use('1', EXECUTE_TOOL_NAME, {
      tool_name: 'Edit',
      params: { file_path: 'src/a.ts' },
    }),
    result('1'),
    use('2', EXECUTE_TOOL_NAME, {
      tool_name: 'PowerShell',
      params: { command: 'bun test' },
    }),
    result('2', true),
  ]

  test('are seen as the tool they wrap', () => {
    const evidence = collectEvidence(wrapped)
    expect(evidence.editedFiles).toEqual(['src/a.ts'])
    expect(evidence.commands).toEqual([{ command: 'bun test', failed: true }])
    expect(unfinishedWorkReminder(wrapped)).toContain('`bun test`')
  })
})

describe('finished-look warnings', () => {
  test('a test file edit, a narrowed test command and a placeholder become warnings', () => {
    const note = evidenceNote(
      collectEvidence([
        use('1', 'Edit', {
          file_path: 'src/a.test.ts',
          old_string: 'expect(x).toBe(1)',
          new_string: 'expect(x).toBe(2) // TODO check',
        }),
        result('1'),
        use('2', 'Bash', { command: 'bun test' }),
        result('2', true),
        use('3', 'Bash', { command: 'bun test -t other' }),
        result('3'),
      ]),
      'Done.',
    )
    expect(note).toContain(
      'Warning: This agent edited test files (1): src/a.test.ts',
    )
    expect(note).toContain('`bun test -t other`')
    expect(note).toContain('placeholder text')
  })

  test('ordinary work adds no warning', () => {
    const note = evidenceNote(
      collectEvidence([
        use('1', 'Edit', { file_path: 'src/a.ts', new_string: 'return 1' }),
        result('1'),
        use('2', 'Bash', { command: 'bun test' }),
        result('2'),
      ]),
      'Done.',
    )
    expect(note).not.toContain('Warning')
  })
})
