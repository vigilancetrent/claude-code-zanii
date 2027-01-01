import { describe, expect, test } from 'bun:test'
import {
  FILE_NOT_READ_ERROR,
  FILE_UNEXPECTEDLY_MODIFIED_ERROR,
} from '@claude-code-best/builtin-tools/tools/FileEditTool/constants.js'
import { applyEdits } from '@claude-code-best/builtin-tools/tools/MultiEditTool/MultiEditTool.js'
import { editFailureCause, editFailureDetail } from '../editFailureEvents.js'

function messageOf(result: ReturnType<typeof applyEdits>): string {
  return result.ok ? '' : result.message
}

describe('editFailureCause', () => {
  test('names the cause from the message the model is shown', () => {
    expect(
      editFailureCause('String to replace not found in file.\nString: x'),
    ).toBe('not_found')
    expect(
      editFailureCause(
        'Found 3 matches of the string to replace, but replace_all is false.',
      ),
    ).toBe('not_unique')
    expect(editFailureCause(FILE_NOT_READ_ERROR)).toBe('not_read')
    expect(editFailureCause(FILE_UNEXPECTEDLY_MODIFIED_ERROR)).toBe(
      'changed_since_read',
    )
    expect(
      editFailureCause(
        'File has been modified since read, either by the user or by a linter.',
      ),
    ).toBe('changed_since_read')
    expect(editFailureCause('File does not exist.')).toBe('other')
  })

  test('names the cause of a failed MultiEdit', () => {
    const file = 'a = 1\nb = 2\nc = 1\n'
    expect(
      editFailureCause(
        messageOf(applyEdits(file, [{ old_string: 'zzz', new_string: 'y' }])),
      ),
    ).toBe('not_found')
    expect(
      editFailureCause(
        messageOf(applyEdits(file, [{ old_string: ' = 1', new_string: '' }])),
      ),
    ).toBe('not_unique')
  })
})

describe('editFailureDetail', () => {
  test('carries the tool, the cause and the model', () => {
    expect(editFailureDetail('Edit', FILE_NOT_READ_ERROR, 'qwen3-coder')).toBe(
      'Edit not_read model=qwen3-coder',
    )
    expect(editFailureDetail('Write', 'disk full', undefined)).toBe(
      'Write other model=unknown',
    )
  })

  test('a failure of another tool is not an edit failure', () => {
    expect(editFailureDetail('Bash', 'String to replace not found', 'm')).toBe(
      undefined,
    )
  })
})
