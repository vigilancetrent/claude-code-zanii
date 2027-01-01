import type { ValidationError } from './validation.js'

export const STRICT_SETTINGS_ENV_VAR = 'CCZ_STRICT_SETTINGS'
const MAX_PROBLEMS_SHOWN_PER_FILE = 3
const TRUTHY_ENV_VALUES = new Set(['1', 'true', 'yes', 'on'])

export function isStrictSettingsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env[STRICT_SETTINGS_ENV_VAR]?.trim().toLowerCase()
  return value !== undefined && TRUTHY_ENV_VALUES.has(value)
}

function describeProblem(error: ValidationError): string {
  return error.path ? `${error.path}: ${error.message}` : error.message
}

export function describeRejectedSettingsFiles(
  errors: readonly ValidationError[],
  isFileRejected: (file: string) => boolean,
): string | null {
  const problemsByFile = new Map<string, string[]>()
  for (const error of errors) {
    if (error.mcpErrorMetadata || !error.file) continue
    const problems = problemsByFile.get(error.file) ?? []
    problems.push(describeProblem(error))
    problemsByFile.set(error.file, problems)
  }
  const sections: string[] = []
  for (const [file, problems] of problemsByFile) {
    if (!isFileRejected(file)) continue
    const shown = problems
      .slice(0, MAX_PROBLEMS_SHOWN_PER_FILE)
      .map(problem => `  - ${problem}`)
    const hiddenCount = problems.length - shown.length
    if (hiddenCount > 0) shown.push(`  - and ${hiddenCount} more`)
    sections.push(
      `Warning: settings file ${file} failed validation and was NOT loaded.\n` +
        `Its permission rules (including deny rules) and hooks are NOT in effect.\n` +
        `${shown.join('\n')}\n`,
    )
  }
  if (sections.length === 0) return null
  return (
    sections.join('') +
    `Fix the file, or set ${STRICT_SETTINGS_ENV_VAR}=1 to make this run stop instead of carrying on.\n`
  )
}

export type RejectedSettingsDecision = {
  warning: string | null
  shouldExit: boolean
}

export function decideOnRejectedSettings(
  errors: readonly ValidationError[],
  isFileRejected: (file: string) => boolean,
  env: Record<string, string | undefined> = process.env,
): RejectedSettingsDecision {
  const warning = describeRejectedSettingsFiles(errors, isFileRejected)
  return {
    warning,
    shouldExit: warning !== null && isStrictSettingsEnabled(env),
  }
}
