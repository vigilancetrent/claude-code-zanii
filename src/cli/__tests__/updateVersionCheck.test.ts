import { describe, expect, test } from 'bun:test'
import {
  classifyNpmViewResult,
  describeVersionCheckFailure,
  isVersionAtLeast,
  packageManagerProgramName,
} from '../updateVersionCheck.js'

const context = { program: 'npm.cmd', timedOut: false, timeoutMs: 30_000 }

describe('packageManagerProgramName', () => {
  test('uses npm.cmd on Windows and npm elsewhere', () => {
    expect(packageManagerProgramName('npm', 'win32')).toBe('npm.cmd')
    expect(packageManagerProgramName('npm', 'linux')).toBe('npm')
    expect(packageManagerProgramName('npm', 'darwin')).toBe('npm')
  })

  test('bun has the same name on every platform', () => {
    expect(packageManagerProgramName('bun', 'win32')).toBe('bun')
    expect(packageManagerProgramName('bun', 'linux')).toBe('bun')
  })
})

describe('isVersionAtLeast', () => {
  test('compares each part as a number', () => {
    expect(isVersionAtLeast('2.14.47', '2.14.47')).toBe(true)
    expect(isVersionAtLeast('2.14.47', '2.14.100')).toBe(false)
    expect(isVersionAtLeast('2.15.0', '2.14.100')).toBe(true)
    expect(isVersionAtLeast('1.99.99', '2.0.0')).toBe(false)
  })

  test('accepts a leading v and a suffix', () => {
    expect(isVersionAtLeast('v2.14.47', '2.14.46')).toBe(true)
    expect(isVersionAtLeast('2.14.47-beta.1', '2.14.48')).toBe(false)
  })
})

describe('classifyNpmViewResult', () => {
  test('finds the version in a clean answer', () => {
    expect(
      classifyNpmViewResult(
        { stdout: '2.14.47\n', stderr: '', code: 0 },
        context,
      ),
    ).toEqual({ kind: 'found', version: '2.14.47' })
  })

  test('reports a timeout before anything else', () => {
    const outcome = classifyNpmViewResult(
      { stdout: '', stderr: '', code: 1 },
      { ...context, timedOut: true },
    )
    expect(outcome).toEqual({ kind: 'timed-out', timeoutMs: 30_000 })
  })

  test('reports a program that never ran', () => {
    const outcome = classifyNpmViewResult(
      { stdout: '', stderr: '', code: 1, error: 'spawn ENOENT' },
      context,
    )
    expect(outcome).toEqual({
      kind: 'could-not-start',
      program: 'npm.cmd',
      detail: 'spawn ENOENT',
    })
  })

  test("keeps npm's own error text", () => {
    const outcome = classifyNpmViewResult(
      {
        stdout: '',
        stderr: 'npm error code E404\nnpm error 404 Not Found',
        code: 1,
      },
      context,
    )
    expect(outcome.kind).toBe('npm-error')
    expect(describeVersionCheckFailure(outcome as never)).toContain('E404')
  })

  test('does not accept output that is not a version', () => {
    const outcome = classifyNpmViewResult(
      { stdout: 'hello', stderr: '', code: 0 },
      context,
    )
    expect(outcome.kind).toBe('npm-error')
  })
})

describe('describeVersionCheckFailure', () => {
  test('each failure says what failed', () => {
    expect(
      describeVersionCheckFailure({
        kind: 'program-not-found',
        program: 'npm.cmd',
      }),
    ).toContain('Could not find npm.cmd')
    expect(
      describeVersionCheckFailure({ kind: 'timed-out', timeoutMs: 30_000 }),
    ).toContain('30 seconds')
    expect(
      describeVersionCheckFailure({
        kind: 'could-not-start',
        program: 'npm',
        detail: 'spawn EACCES',
      }),
    ).toBe('Could not start npm: spawn EACCES')
    expect(
      describeVersionCheckFailure({
        kind: 'npm-error',
        exitCode: 1,
        detail: 'boom',
      }),
    ).toBe('npm exited with code 1:\nboom')
  })
})
