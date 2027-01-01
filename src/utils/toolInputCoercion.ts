import type { z } from 'zod/v4'

const MAX_ROUNDS = 3

type Issue = z.core.$ZodIssue
type Container = Record<PropertyKey, unknown>

function parentOf(root: unknown, path: PropertyKey[]): Container | undefined {
  let current = root
  for (const key of path.slice(0, -1)) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Container)[key]
  }
  return typeof current === 'object' && current !== null
    ? (current as Container)
    : undefined
}

function parseAs(text: string, kind: 'array' | 'object'): unknown {
  try {
    const value: unknown = JSON.parse(text)
    const matches =
      kind === 'array'
        ? Array.isArray(value)
        : typeof value === 'object' && value !== null && !Array.isArray(value)
    return matches ? value : undefined
  } catch {
    return undefined
  }
}

function convert(value: unknown, expected: string): unknown {
  if (typeof value === 'string') {
    const text = value.trim()
    if (expected === 'number' || expected === 'int')
      return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : undefined
    if (expected === 'boolean')
      return text === 'true' ? true : text === 'false' ? false : undefined
    if (expected === 'array' || expected === 'object')
      return parseAs(text, expected)
  }
  if (expected === 'string' && typeof value === 'number') return String(value)
  return undefined
}

function fixIssue(root: unknown, issue: Issue, mayDropFields: boolean) {
  if (issue.code === 'unrecognized_keys') {
    const target = parentOf(root, [...issue.path, ''])
    if (!mayDropFields || !target) return false
    for (const key of issue.keys) delete target[key]
    return true
  }
  if (issue.code !== 'invalid_type' || !issue.path.length) return false
  const parent = parentOf(root, issue.path)
  const key = issue.path.at(-1)!
  if (!parent || !Object.hasOwn(parent, key)) return false
  if (parent[key] === null) {
    delete parent[key]
    return true
  }
  const converted = convert(parent[key], issue.expected)
  if (converted === undefined) return false
  parent[key] = converted
  return true
}

export function coerceToolInput<T extends z.ZodType>(
  schema: T,
  input: Record<string, unknown>,
  mayDropFields: boolean,
): Record<string, unknown> | undefined {
  const fixed = structuredClone(input)
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const parsed = schema.safeParse(fixed)
    if (parsed.success) return fixed
    const changes = parsed.error.issues.map(issue =>
      fixIssue(fixed, issue, mayDropFields),
    )
    if (!changes.some(Boolean)) return undefined
  }
  return schema.safeParse(fixed).success ? fixed : undefined
}

const TOOLS_THAT_IGNORE_EXTRA_FIELDS = new Set(['Read', 'Grep', 'Glob'])

export function parseToolInputWithRepair<T extends z.ZodType>(
  toolName: string,
  schema: T,
  input: unknown,
): { parsed: ReturnType<T['safeParse']>; wasRepaired: boolean } {
  const parsed = schema.safeParse(input) as ReturnType<T['safeParse']>
  if (parsed.success || typeof input !== 'object' || input === null)
    return { parsed, wasRepaired: false }
  const repaired = coerceToolInput(
    schema,
    input as Record<string, unknown>,
    TOOLS_THAT_IGNORE_EXTRA_FIELDS.has(toolName),
  )
  if (!repaired) return { parsed, wasRepaired: false }
  return {
    parsed: schema.safeParse(repaired) as ReturnType<T['safeParse']>,
    wasRepaired: true,
  }
}
