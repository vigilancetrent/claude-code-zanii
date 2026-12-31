import type {
  ConductorSentinelConfig,
  SentinelPatternConfig,
} from './jobFile.js'

export type SentinelSurface = 'edit' | 'command' | 'read'
export type SentinelMode = 'hold' | 'watch' | 'off'
export type SentinelAction = 'block' | 'warn' | 'record'

export type CompiledSentinelPattern = {
  id: string
  on: SentinelSurface
  severity: string
  match: RegExp
  path: RegExp | null
}

export type SentinelCompileProblem = { id: string; problem: string }

export type CompiledSentinel = {
  mode: SentinelMode
  patterns: CompiledSentinelPattern[]
  problems: SentinelCompileProblem[]
}

export type SentinelHit = {
  pattern: CompiledSentinelPattern
  action: SentinelAction
}

const CASE_INSENSITIVE_PREFIX = '(?i)'
const DEFAULT_SEVERITY = 'warning'
const BLOCKING_SEVERITY = 'critical'

export function compileSentinelRegex(source: string): RegExp {
  if (source.startsWith(CASE_INSENSITIVE_PREFIX)) {
    return new RegExp(source.slice(CASE_INSENSITIVE_PREFIX.length), 'i')
  }
  return new RegExp(source)
}

function compilePattern(
  pattern: SentinelPatternConfig,
): CompiledSentinelPattern {
  return {
    id: pattern.id,
    on: pattern.on,
    severity: pattern.severity ?? DEFAULT_SEVERITY,
    match: compileSentinelRegex(pattern.match),
    path:
      pattern.on === 'edit' && pattern.path
        ? compileSentinelRegex(pattern.path)
        : null,
  }
}

export function compileSentinel(
  config: ConductorSentinelConfig | null,
): CompiledSentinel {
  const mode = config?.mode ?? 'off'
  const compiled: CompiledSentinel = { mode, patterns: [], problems: [] }
  if (mode === 'off') return compiled
  for (const pattern of config?.patterns ?? []) {
    try {
      compiled.patterns.push(compilePattern(pattern))
    } catch (error) {
      compiled.problems.push({
        id: pattern.id,
        problem: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return compiled
}

function actionFor(
  mode: SentinelMode,
  surface: SentinelSurface,
  severity: string,
): SentinelAction {
  if (mode !== 'hold') return 'record'
  if (surface === 'read') return 'warn'
  return severity === BLOCKING_SEVERITY ? 'block' : 'record'
}

export function findSentinelHits(
  sentinel: CompiledSentinel,
  surface: SentinelSurface,
  text: string,
  filePath: string | null,
): SentinelHit[] {
  if (sentinel.mode === 'off') return []
  const normalisedPath = filePath ? filePath.replace(/\\/g, '/') : null
  return sentinel.patterns
    .filter(pattern => pattern.on === surface)
    .filter(
      pattern =>
        !pattern.path ||
        (normalisedPath !== null && pattern.path.test(normalisedPath)),
    )
    .filter(pattern => pattern.match.test(text))
    .map(pattern => ({
      pattern,
      action: actionFor(sentinel.mode, surface, pattern.severity),
    }))
}
