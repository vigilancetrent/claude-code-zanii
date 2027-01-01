import { isAbsolute, relative, resolve } from 'path'
import { secretPathsInCommand } from './secretCommands.js'
import { isSecretPath, toPosix } from './secretPaths.js'

export type ConductorAction = { kind: string; target: string }

const ANY_TARGET = '*'
const SHELL_TOOLS = new Set(['Bash', 'Monitor', 'PowerShell'])
const URL_TOOLS = new Set(['WebBrowser', 'WebFetch', 'VaultHttpFetch'])
const WRAPPER_TOOL = 'ExecuteExtraTool'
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

function shellCommandActions(
  toolName: string,
  command: string,
  cwd: string,
): ConductorAction[] {
  const shell = toolName === 'PowerShell' ? 'powershell' : 'bash'
  return [
    ...pushActions(command),
    ...destroyActions(command),
    ...netActions(command),
    ...secretPathsInCommand(command, shell).map(path => ({
      kind: 'secret',
      target: relativeToCwd(path, cwd),
    })),
  ]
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

export type ToolCall = { toolName: string; input: Record<string, unknown> }

export function unwrapToolCall(call: ToolCall): ToolCall {
  const { tool_name: innerName, params } = call.input
  if (call.toolName !== WRAPPER_TOOL || typeof innerName !== 'string') {
    return call
  }
  const innerInput =
    typeof params === 'object' && params !== null
      ? (params as Record<string, unknown>)
      : {}
  return unwrapToolCall({ toolName: innerName, input: innerInput })
}

function withoutRepeats(actions: ConductorAction[]): ConductorAction[] {
  return actions.filter(
    (action, index) =>
      actions.findIndex(
        other => other.kind === action.kind && other.target === action.target,
      ) === index,
  )
}

export function mapToolCallToActions(
  outerName: string,
  outerInput: Record<string, unknown>,
  cwd: string,
): ConductorAction[] {
  const { toolName, input } = unwrapToolCall({
    toolName: outerName,
    input: outerInput,
  })
  return withoutRepeats(actionsOf(toolName, input, cwd))
}

function actionsOf(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): ConductorAction[] {
  if (toolName.startsWith('mcp__')) return mcpActions(toolName)
  if (SHELL_TOOLS.has(toolName)) {
    const command = readStringField(input, 'command')
    return command ? shellCommandActions(toolName, command, cwd) : []
  }
  if (toolName === 'WebSearch') return [{ kind: 'net', target: ANY_TARGET }]
  if (toolName === 'Grep') {
    const searched = readStringField(input, 'path')
    return searched ? secretActions(searched, cwd) : []
  }
  if (URL_TOOLS.has(toolName)) {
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
