import { basename, isAbsolute, relative, resolve } from 'path'

export type ConductorAction = { kind: string; target: string }

const ANY_TARGET = '*'
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const FILE_PATH_TOOLS = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
])
const SEND_WORDS = ['send', 'reply', 'post']

const GIT_PUSH = /\bgit\s+(?:-\S+\s+)*push\b([^;&|\n]*)/i
const FORCE_FLAG = /(?:^|\s)(?:--force(?:-with-lease)?(?:=\S*)?|-f)(?=\s|$)/
const DESTROY_PATTERNS: RegExp[] = [
  /\brm\s+(?:-\w*r\w*|--recursive)(?:\s+-\S+)*(?:\s+([^\s;&|]+))?/i,
  /\bgit\s+reset\s+--hard(?:\s+([^\s;&|]+))?/i,
  /\bgit\s+clean\s+-\w*f\w*(?:\s+-\S+)*(?:\s+([^\s;&|]+))?/i,
  /\bDROP\s+(?:TABLE|DATABASE)\s+(?:IF\s+EXISTS\s+)?[`"[]?([\w.]+)?/i,
]
const REMOVE_ITEM_RECURSE = /\bRemove-Item\b[^;&|\n]*?-Recurse\b/i
const REMOVE_ITEM_PATH =
  /\bRemove-Item\s+(?:-\w+\s+)*(?:-Path\s+)?['"]?([^\s'";&|-][^\s'";&|]*)/i
const NET_COMMAND =
  /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i
const URL_PATTERN = /\bhttps?:\/\/[^\s'"<>]+/i

function pushRemote(argumentsText: string): string {
  const words = argumentsText.trim().split(/\s+/).filter(Boolean)
  const remote = words.find(word => !word.startsWith('-'))
  return remote ?? ANY_TARGET
}

function pushActions(command: string): ConductorAction[] {
  const pushMatch = GIT_PUSH.exec(command)
  if (!pushMatch) return []
  const argumentsText = pushMatch[1] ?? ''
  const kind = FORCE_FLAG.test(argumentsText) ? 'force_push' : 'push'
  return [{ kind, target: pushRemote(argumentsText) }]
}

function destroyActions(command: string): ConductorAction[] {
  if (REMOVE_ITEM_RECURSE.test(command)) {
    const pathMatch = REMOVE_ITEM_PATH.exec(command)
    return [{ kind: 'destroy', target: pathMatch?.[1] ?? ANY_TARGET }]
  }
  for (const pattern of DESTROY_PATTERNS) {
    const destroyMatch = pattern.exec(command)
    if (!destroyMatch) continue
    return [{ kind: 'destroy', target: destroyMatch[1] ?? ANY_TARGET }]
  }
  return []
}

export function urlHost(url: string): string | null {
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

function netActions(command: string): ConductorAction[] {
  if (!NET_COMMAND.test(command)) return []
  const urlMatch = URL_PATTERN.exec(command)
  if (!urlMatch) return []
  const host = urlHost(urlMatch[0])
  return host ? [{ kind: 'net', target: host }] : []
}

export function shellCommandActions(command: string): ConductorAction[] {
  return [
    ...pushActions(command),
    ...destroyActions(command),
    ...netActions(command),
  ]
}

function toPosix(path: string): string {
  return path.replace(/\\/g, '/')
}

export function isSecretPath(path: string): boolean {
  const posixPath = toPosix(path)
  if (basename(posixPath).startsWith('.env')) return true
  return /(^|\/)secrets\//.test(posixPath)
}

function relativeToCwd(path: string, cwd: string): string {
  const absolutePath = isAbsolute(path) ? path : resolve(cwd, path)
  return toPosix(relative(cwd, absolutePath))
}

function secretActions(path: string, cwd: string): ConductorAction[] {
  const relativePath = relativeToCwd(path, cwd)
  if (!isSecretPath(relativePath) && !isSecretPath(path)) return []
  return [{ kind: 'secret', target: relativePath }]
}

function mcpActions(toolName: string): ConductorAction[] {
  const target = toolName.slice('mcp__'.length)
  const actions: ConductorAction[] = [{ kind: 'mcp', target }]
  const lowerName = toolName.toLowerCase()
  if (SEND_WORDS.some(word => lowerName.includes(word))) {
    actions.push({ kind: 'send', target })
  }
  return actions
}

function readStringField(
  input: Record<string, unknown>,
  field: string,
): string | null {
  const value = input[field]
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function filePathOfToolInput(
  toolName: string,
  input: Record<string, unknown>,
): string | null {
  if (!FILE_PATH_TOOLS.has(toolName)) return null
  return (
    readStringField(input, 'file_path') ??
    readStringField(input, 'notebook_path')
  )
}

export function mapToolCallToActions(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): ConductorAction[] {
  if (toolName.startsWith('mcp__')) return mcpActions(toolName)
  if (SHELL_TOOLS.has(toolName)) {
    const command = readStringField(input, 'command')
    return command ? shellCommandActions(command) : []
  }
  if (toolName === 'WebFetch') {
    const url = readStringField(input, 'url')
    const host = url ? urlHost(url) : null
    return host ? [{ kind: 'net', target: host }] : []
  }
  const filePath = filePathOfToolInput(toolName, input)
  return filePath ? secretActions(filePath, cwd) : []
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .split('')
    .map(character => {
      if (character === '*') return '.*'
      if (character === '?') return '.'
      return character.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    })
    .join('')
  return new RegExp(`^${escaped}$`, 's')
}

export function globMatches(glob: string, target: string): boolean {
  return globToRegExp(glob).test(target)
}
