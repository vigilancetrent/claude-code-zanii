import { quote } from 'shell-quote'

export const DEFAULT_RUNNER_TIMEOUT_MS = 10 * 60 * 1000
export const MAX_RUNNER_TIMEOUT_MS = 60 * 60 * 1000
export const DEFAULT_RUNNER_OUTPUT_CHARS = 50_000
export const MAX_RUNNER_OUTPUT_CHARS = 500_000
export const STDERR_TAIL_CHARS = 4_000

const SOURCES_THAT_MAY_NAME_A_PROGRAM = new Set([
  'userSettings',
  'flagSettings',
  'policySettings',
])
const RUNNER_KIND = 'command'
const FIRST_PRINTABLE_CHAR_CODE = 0x20
const DELETE_CHAR_CODE = 0x7f

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < FIRST_PRINTABLE_CHAR_CODE || code === DELETE_CHAR_CODE)
      return true
  }
  return false
}

export type ExternalRunner = {
  command: string
  args: string[]
  timeoutMs: number
  maxOutputChars: number
}

export type ExternalRunnerParse =
  | { runner: ExternalRunner | undefined; error?: undefined }
  | { runner?: undefined; error: string }

export type RunnerCommand = {
  file: string
  args: string[]
  commandLine: string
}

export type RunnerFailure =
  | { kind: 'denied'; message: string }
  | { kind: 'start'; message: string }
  | { kind: 'exit'; code: number | null; signal: string | null }
  | { kind: 'timeout'; timeoutMs: number }
  | { kind: 'empty' }

export function mayNameAProgram(source: string): boolean {
  return SOURCES_THAT_MAY_NAME_A_PROGRAM.has(source)
}

export function untrustedRunnerError(source: string): string {
  return `This agent sets "runner", which starts a program. That is only allowed in your own user agents folder, a managed policy or the --agents flag. This file comes from ${source}, so it was not loaded and no program will run.`
}

function parseBoundedInteger(
  value: unknown,
  name: string,
  fallback: number,
  maximum: number,
): number | string {
  if (value === undefined || value === null) return fallback
  const parsed = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed <= 0)
    return `"${name}" must be a positive whole number`
  if (parsed > maximum) return `"${name}" must be at most ${maximum}`
  return parsed
}

function parseArgs(value: unknown): string[] | string {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return '"args" must be a list'
  const args: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' && typeof item !== 'number')
      return '"args" may only hold text or numbers'
    const text = String(item)
    if (hasControlCharacter(text))
      return '"args" must not contain line breaks or control characters'
    args.push(text)
  }
  return args
}

export function parseExternalRunner(
  fields: Record<string, unknown>,
  source: string,
): ExternalRunnerParse {
  if (fields.runner === undefined || fields.runner === null)
    return { runner: undefined }
  if (!mayNameAProgram(source)) return { error: untrustedRunnerError(source) }
  if (fields.runner !== RUNNER_KIND)
    return { error: `"runner" must be "${RUNNER_KIND}"` }
  const command = fields.command
  if (typeof command !== 'string' || command.trim() === '')
    return { error: '"runner: command" needs a "command" naming the program' }
  if (hasControlCharacter(command))
    return {
      error: '"command" must not contain line breaks or control characters',
    }
  const args = parseArgs(fields.args)
  if (typeof args === 'string') return { error: args }
  const timeoutMs = parseBoundedInteger(
    fields.timeoutMs,
    'timeoutMs',
    DEFAULT_RUNNER_TIMEOUT_MS,
    MAX_RUNNER_TIMEOUT_MS,
  )
  if (typeof timeoutMs === 'string') return { error: timeoutMs }
  const maxOutputChars = parseBoundedInteger(
    fields.maxOutputChars,
    'maxOutputChars',
    DEFAULT_RUNNER_OUTPUT_CHARS,
    MAX_RUNNER_OUTPUT_CHARS,
  )
  if (typeof maxOutputChars === 'string') return { error: maxOutputChars }
  return {
    runner: { command: command.trim(), args, timeoutMs, maxOutputChars },
  }
}

export function buildRunnerCommand(runner: ExternalRunner): RunnerCommand {
  return {
    file: runner.command,
    args: [...runner.args],
    commandLine: quote([runner.command, ...runner.args]),
  }
}

export function outputCutNotice(
  maxOutputChars: number,
  droppedChars: number,
): string {
  return `\n[Output cut at ${maxOutputChars} characters. ${droppedChars} more characters were dropped.]`
}

export function cutOutput(output: string, maxOutputChars: number): string {
  if (output.length <= maxOutputChars) return output
  return (
    output.slice(0, maxOutputChars) +
    outputCutNotice(maxOutputChars, output.length - maxOutputChars)
  )
}

export function tailOf(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : text.slice(text.length - maxChars)
}

function describeFailure(failure: RunnerFailure): string {
  switch (failure.kind) {
    case 'denied':
      return `permission to run it was not given: ${failure.message}`
    case 'start':
      return `the program could not be started: ${failure.message}`
    case 'timeout':
      return `it did not finish within ${failure.timeoutMs} ms and was stopped`
    case 'empty':
      return 'it exited without writing any output'
    case 'exit':
      return failure.code === null
        ? `it was stopped by signal ${failure.signal ?? 'unknown'}`
        : `it exited with code ${failure.code}`
  }
}

export function formatFailureReport(report: {
  agentType: string
  commandLine: string
  failure: RunnerFailure
  stderrTail: string
}): string {
  const { agentType, commandLine, failure, stderrTail } = report
  const stderr = stderrTail.trim()
  return [
    `External helper "${agentType}" FAILED: ${describeFailure(failure)}.`,
    `Command: ${commandLine}`,
    stderr === ''
      ? 'The program wrote nothing to standard error.'
      : `Last part of standard error:\n${tailOf(stderr, STDERR_TAIL_CHARS)}`,
    'The task was not completed by this helper. Files may still have changed before it failed. Check before relying on anything.',
  ].join('\n')
}
