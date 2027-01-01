import { describe, expect, test } from 'bun:test'
import { parse } from 'shell-quote'
import { externalProgramNote } from 'src/utils/agentEvidence.js'
import {
  buildRunnerCommand,
  cutOutput,
  DEFAULT_RUNNER_OUTPUT_CHARS,
  DEFAULT_RUNNER_TIMEOUT_MS,
  formatFailureReport,
  MAX_RUNNER_TIMEOUT_MS,
  mayNameAProgram,
  parseExternalRunner,
  STDERR_TAIL_CHARS,
} from '../externalRunner.js'
import {
  type ExternalProgramRun,
  runExternalProgram,
} from '../runExternalProgram.js'

const RUNNER_FIELDS = { runner: 'command', command: 'other-agent' }

describe('parseExternalRunner', () => {
  test('an agent without a runner field has no runner, whatever its source', () => {
    for (const source of ['userSettings', 'projectSettings', 'plugin']) {
      expect(parseExternalRunner({ name: 'plain' }, source)).toEqual({
        runner: undefined,
      })
    }
  })

  test('fills in the default time limit and output limit', () => {
    expect(parseExternalRunner(RUNNER_FIELDS, 'userSettings')).toEqual({
      runner: {
        command: 'other-agent',
        args: [],
        timeoutMs: DEFAULT_RUNNER_TIMEOUT_MS,
        maxOutputChars: DEFAULT_RUNNER_OUTPUT_CHARS,
      },
    })
  })

  test('keeps the args list and the limits from the file', () => {
    const parsed = parseExternalRunner(
      {
        ...RUNNER_FIELDS,
        args: ['--print', 3],
        timeoutMs: '90000',
        maxOutputChars: 1200,
      },
      'policySettings',
    )
    expect(parsed.runner).toEqual({
      command: 'other-agent',
      args: ['--print', '3'],
      timeoutMs: 90_000,
      maxOutputChars: 1200,
    })
  })

  test('rejects a missing program, a wrong runner kind and bad limits', () => {
    const invalid: Record<string, unknown>[] = [
      { runner: 'command' },
      { runner: 'command', command: '   ' },
      { runner: 'shell', command: 'other-agent' },
      { ...RUNNER_FIELDS, command: 'other-agent\nrm' },
      { ...RUNNER_FIELDS, args: '--print' },
      { ...RUNNER_FIELDS, args: [{ nested: true }] },
      { ...RUNNER_FIELDS, args: ['one\ntwo'] },
      { ...RUNNER_FIELDS, timeoutMs: 0 },
      { ...RUNNER_FIELDS, timeoutMs: 1.5 },
      { ...RUNNER_FIELDS, timeoutMs: MAX_RUNNER_TIMEOUT_MS + 1 },
      { ...RUNNER_FIELDS, maxOutputChars: -1 },
      { ...RUNNER_FIELDS, maxOutputChars: 'many' },
    ]
    for (const fields of invalid) {
      const parsed = parseExternalRunner(fields, 'userSettings')
      expect(parsed.runner).toBeUndefined()
      expect(typeof parsed.error).toBe('string')
    }
  })
})

describe('runner trust', () => {
  test('only the user, a policy or the flag may name a program', () => {
    for (const source of ['userSettings', 'flagSettings', 'policySettings'])
      expect(mayNameAProgram(source)).toBe(true)
    for (const source of [
      'projectSettings',
      'localSettings',
      'plugin',
      'built-in',
      '',
    ])
      expect(mayNameAProgram(source)).toBe(false)
  })

  test('a runner from a project, a local file or a plugin is an error and never a runner', () => {
    for (const source of ['projectSettings', 'localSettings', 'plugin']) {
      const parsed = parseExternalRunner(RUNNER_FIELDS, source)
      expect(parsed.runner).toBeUndefined()
      expect(parsed.error).toContain('no program will run')
      expect(parsed.error).toContain(source)
    }
  })
})

describe('buildRunnerCommand', () => {
  test('is built only from the definition, so task text cannot reach it', () => {
    expect(buildRunnerCommand.length).toBe(1)
    const command = buildRunnerCommand({
      command: 'other-agent',
      args: ['--print'],
      timeoutMs: 1000,
      maxOutputChars: 100,
    })
    expect(command).toEqual({
      file: 'other-agent',
      args: ['--print'],
      commandLine: 'other-agent --print',
    })
  })

  test('quotes shell syntax in args so the approved line is one program call', () => {
    const args = ['--note', 'a; rm -rf / && $(whoami) | `id` > out']
    const command = buildRunnerCommand({
      command: 'C:\\Program Files\\tool\\other agent.exe',
      args,
      timeoutMs: 1000,
      maxOutputChars: 100,
    })
    expect(parse(command.commandLine)).toEqual([
      'C:\\Program Files\\tool\\other agent.exe',
      ...args,
    ])
  })
})

describe('cutOutput', () => {
  test('leaves output at or under the limit alone', () => {
    expect(cutOutput('abcde', 5)).toBe('abcde')
  })

  test('cuts at the limit and says how much was dropped', () => {
    const cut = cutOutput('abcdefghij', 4)
    expect(cut.startsWith('abcd\n')).toBe(true)
    expect(cut).not.toContain('efghij')
    expect(cut).toContain('4 characters')
    expect(cut).toContain('6 more')
  })
})

describe('formatFailureReport', () => {
  const base = { agentType: 'other', commandLine: 'other-agent --print' }

  test('says the helper failed, why, and shows the end of standard error', () => {
    const report = formatFailureReport({
      ...base,
      failure: { kind: 'exit', code: 3, signal: null },
      stderrTail: `${'x'.repeat(STDERR_TAIL_CHARS)}the real cause`,
    })
    expect(report).toContain('FAILED')
    expect(report).toContain('exited with code 3')
    expect(report).toContain('other-agent --print')
    expect(report.includes('the real cause')).toBe(true)
    expect(report.length).toBeLessThan(STDERR_TAIL_CHARS + 600)
  })

  test('names a timeout, a start failure, a refusal and empty output', () => {
    const reasons = [
      formatFailureReport({
        ...base,
        failure: { kind: 'timeout', timeoutMs: 250 },
        stderrTail: '',
      }),
      formatFailureReport({
        ...base,
        failure: { kind: 'start', message: 'spawn ENOENT' },
        stderrTail: '',
      }),
      formatFailureReport({
        ...base,
        failure: { kind: 'denied', message: 'blocked by a deny rule' },
        stderrTail: '',
      }),
      formatFailureReport({
        ...base,
        failure: { kind: 'empty' },
        stderrTail: '',
      }),
    ]
    expect(reasons[0]).toContain('250 ms')
    expect(reasons[1]).toContain('spawn ENOENT')
    expect(reasons[2]).toContain('blocked by a deny rule')
    expect(reasons[3]).toContain('without writing any output')
    for (const reason of reasons) expect(reason).toContain('FAILED')
  })
})

describe('externalProgramNote', () => {
  test('tells the parent that ccz did not observe the work', () => {
    const note = externalProgramNote('other-agent --print')
    expect(note).toContain('external program')
    expect(note).toContain('other-agent --print')
    expect(note).toContain('Files may have changed')
  })
})

const UPPER_CASE_STDIN =
  "let text='';process.stdin.on('data',chunk=>{text+=chunk});process.stdin.on('end',()=>process.stdout.write(text.toUpperCase()))"

function scriptRun(
  script: string,
  overrides: Partial<ExternalProgramRun> = {},
): ExternalProgramRun {
  return {
    file: process.execPath,
    args: ['-e', script],
    input: 'fix the bug; $(echo injected)',
    cwd: process.cwd(),
    env: process.env,
    timeoutMs: 20_000,
    maxOutputChars: 1000,
    signal: new AbortController().signal,
    ...overrides,
  }
}

describe('runExternalProgram', () => {
  test('pipes the task to standard input and returns standard output', async () => {
    expect(await runExternalProgram(scriptRun(UPPER_CASE_STDIN))).toEqual({
      status: 'succeeded',
      output: 'FIX THE BUG; $(ECHO INJECTED)',
    })
  })

  test('cuts output that passes the limit', async () => {
    const result = await runExternalProgram(
      scriptRun("process.stdout.write('y'.repeat(500))", {
        maxOutputChars: 40,
      }),
    )
    if (result.status !== 'succeeded') throw new Error(result.status)
    expect(result.output.startsWith(`${'y'.repeat(40)}\n`)).toBe(true)
    expect(result.output).toContain('460 more')
  })

  test('reports a non-zero exit with the end of standard error', async () => {
    const result = await runExternalProgram(
      scriptRun(
        "process.stdout.write('partial');process.stderr.write('boom');process.exit(3)",
      ),
    )
    expect(result).toEqual({
      status: 'failed',
      failure: { kind: 'exit', code: 3, signal: null },
      stderrTail: 'boom',
    })
  })

  test('never treats empty output as success', async () => {
    const result = await runExternalProgram(scriptRun('process.exit(0)'))
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.failure.kind).toBe('empty')
  })

  test('stops a program that passes its time limit', async () => {
    const started = Date.now()
    const result = await runExternalProgram(
      scriptRun('setInterval(()=>{},1000)', { timeoutMs: 400 }),
    )
    expect(result.status).toBe('failed')
    if (result.status === 'failed')
      expect(result.failure).toEqual({ kind: 'timeout', timeoutMs: 400 })
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  test('stops the program when the parent turn is cancelled', async () => {
    const controller = new AbortController()
    const running = runExternalProgram(
      scriptRun('setInterval(()=>{},1000)', { signal: controller.signal }),
    )
    setTimeout(() => controller.abort(), 300)
    expect(await running).toEqual({ status: 'cancelled' })
  })

  test('reports a program that cannot be started', async () => {
    const result = await runExternalProgram(
      scriptRun('', { file: 'ccz-no-such-helper-program' }),
    )
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.failure.kind).toBe('start')
  })
})
