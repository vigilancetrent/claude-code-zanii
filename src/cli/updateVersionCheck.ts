export type PackageManager = 'npm' | 'bun'

export const VERSION_CHECK_TIMEOUT_MS = 30_000
const MAX_NPM_ERROR_LINES = 5
const VERSION_PATTERN = /^\d+\.\d+\.\d+/

export function packageManagerProgramName(
  manager: PackageManager,
  platform: NodeJS.Platform = process.platform,
): string {
  if (manager === 'npm' && platform === 'win32') return 'npm.cmd'
  return manager
}

function versionParts(version: string): number[] {
  return version
    .replace(/^\D+/, '')
    .split('.')
    .slice(0, 3)
    .map(part => Number.parseInt(part, 10) || 0)
}

export function isVersionAtLeast(version: string, minimum: string): boolean {
  const have = versionParts(version)
  const want = versionParts(minimum)
  for (let index = 0; index < 3; index++) {
    const difference = (have[index] ?? 0) - (want[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

export type VersionCheckOutcome =
  | { kind: 'found'; version: string }
  | { kind: 'program-not-found'; program: string }
  | { kind: 'timed-out'; timeoutMs: number }
  | { kind: 'could-not-start'; program: string; detail: string }
  | { kind: 'npm-error'; exitCode: number; detail: string }

export type NpmViewResult = {
  stdout: string
  stderr: string
  code: number
  error?: string
}

function lastLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(line => line.length > 0)
    .slice(-MAX_NPM_ERROR_LINES)
    .join('\n')
}

export function classifyNpmViewResult(
  result: NpmViewResult,
  context: { program: string; timedOut: boolean; timeoutMs: number },
): VersionCheckOutcome {
  if (context.timedOut) {
    return { kind: 'timed-out', timeoutMs: context.timeoutMs }
  }
  const output = result.stdout.trim()
  if (result.code === 0 && VERSION_PATTERN.test(output)) {
    return { kind: 'found', version: output }
  }
  const detail = lastLines(result.stderr) || lastLines(result.stdout)
  if (result.code !== 0 && detail === '') {
    return {
      kind: 'could-not-start',
      program: context.program,
      detail: result.error ?? 'no output',
    }
  }
  return {
    kind: 'npm-error',
    exitCode: result.code,
    detail: detail || 'npm printed no version',
  }
}

export function describeVersionCheckFailure(
  outcome: Exclude<VersionCheckOutcome, { kind: 'found' }>,
): string {
  switch (outcome.kind) {
    case 'program-not-found':
      return `Could not find ${outcome.program} on PATH. Install Node.js, or add npm to PATH, then try again.`
    case 'timed-out':
      return `The npm registry did not answer within ${Math.round(outcome.timeoutMs / 1000)} seconds. Check the network or the registry setting (npm config get registry), then try again.`
    case 'could-not-start':
      return `Could not start ${outcome.program}: ${outcome.detail}`
    case 'npm-error':
      return `npm exited with code ${outcome.exitCode}:\n${outcome.detail}`
  }
}
