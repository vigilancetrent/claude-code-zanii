import { describe, expect, test } from 'bun:test'
import type { HooksSettings } from '../../settings/types.js'
import {
  isPostEditCheckHook,
  keepTail,
  MAX_CHECK_OUTPUT_CHARS,
  POST_EDIT_CHECK_MATCHER,
  postEditCheckFeedback,
  withPostEditChecks,
} from '../postEditChecks.js'

const userHook = { type: 'command' as const, command: 'bun run lint' }
const userHooks = {
  PostToolUse: [{ matcher: 'Bash', hooks: [userHook] }],
} as HooksSettings

function checkHook(command = 'bun run lint') {
  const built = withPostEditChecks(userHooks, {
    postEditChecks: { lint: command },
  })
  return built.PostToolUse?.at(-1)?.hooks[0] as { command: string }
}

describe('withPostEditChecks', () => {
  test('the matcher covers all four edit tools', () => {
    const built = withPostEditChecks({}, { postEditChecks: { test: 'x' } })
    expect(built.PostToolUse?.[0]?.matcher?.split('|').sort()).toEqual([
      'Edit',
      'MultiEdit',
      'NotebookEdit',
      'Write',
    ])
    expect(POST_EDIT_CHECK_MATCHER).toMatch(/^[a-zA-Z|]+$/)
  })

  test('marks only the hooks it builds', () => {
    expect(isPostEditCheckHook(checkHook())).toBe(true)
    expect(isPostEditCheckHook(userHook)).toBe(false)
  })
})

describe('postEditCheckFeedback', () => {
  test('a failing check gives feedback with the command, the exit code and stdout', () => {
    const feedback = postEditCheckFeedback(checkHook('bun test'), {
      status: 1,
      stdout: '3 pass\n1 fail: adds numbers',
      stderr: 'error: exited with 1',
    })
    expect(feedback).toContain('exit code 1')
    expect(feedback).toContain('bun test')
    expect(feedback).toContain('1 fail: adds numbers')
    expect(feedback).toContain('error: exited with 1')
  })

  test('a passing check gives none', () => {
    expect(
      postEditCheckFeedback(checkHook(), {
        status: 0,
        stdout: 'all good',
        stderr: '',
      }),
    ).toBeNull()
  })

  test('a user hook with the same command and exit code 1 is left to the normal rules', () => {
    expect(
      postEditCheckFeedback(userHook, {
        status: 1,
        stdout: 'lint error',
        stderr: '',
      }),
    ).toBeNull()
  })

  test('long output keeps its tail', () => {
    const output = `START${'x'.repeat(MAX_CHECK_OUTPUT_CHARS * 2)}\nSUMMARY: 2 failed`
    const feedback = postEditCheckFeedback(checkHook(), {
      status: 1,
      stdout: output,
      stderr: '',
    })
    expect(feedback).toContain('SUMMARY: 2 failed')
    expect(feedback).not.toContain('START')
    expect(feedback).toContain('earlier characters left out')
    expect(keepTail('short', 10)).toBe('short')
  })
})
