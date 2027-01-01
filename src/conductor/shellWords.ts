import { getParserModule, type TsNode } from '../utils/bash/bashParser.js'
import { tryParseShellCommand } from '../utils/bash/shellQuote.js'

export type ShellKind = 'bash' | 'powershell'

export type ShellWords = {
  commands: string[][]
  redirectTargets: string[]
  assignedValues: string[]
}

const REDIRECT_OPERATORS = new Set(['<', '>', '>>', '&>', '<<<'])
const QUOTE_MARKS = new Set(['"', "'", '$"', "$'"])
const SUBSTITUTIONS = new Set(['command_substitution', 'process_substitution'])
const PARSE_TIMEOUT_MS = 200

function emptyWords(): ShellWords {
  return { commands: [], redirectTargets: [], assignedValues: [] }
}

function textOf(node: TsNode): string {
  if (SUBSTITUTIONS.has(node.type)) return ''
  if (node.type === 'raw_string') return node.text.slice(1, -1)
  if (node.type === 'string' || node.type === 'concatenation') {
    return node.children
      .filter(child => !QUOTE_MARKS.has(child.type))
      .map(textOf)
      .join('')
  }
  if (node.type === 'word') return node.text.replace(/\\([\s\S])/g, '$1')
  return node.text
}

function argumentNodesOf(command: TsNode): TsNode[] {
  return command.children.filter(
    child =>
      child.type !== 'variable_assignment' && !child.type.endsWith('_redirect'),
  )
}

function collect(node: TsNode, words: ShellWords): void {
  if (node.type === 'command') {
    words.commands.push(argumentNodesOf(node).map(textOf))
  }
  if (node.type === 'file_redirect') {
    const target = node.children.at(-1)
    if (target) words.redirectTargets.push(textOf(target))
  }
  if (node.type === 'variable_assignment') {
    const value = node.children.at(-1)
    if (value?.type === 'array') {
      words.assignedValues.push(...value.children.map(textOf))
    } else if (value) {
      words.assignedValues.push(textOf(value))
    }
  }
  if (node.type === 'for_statement') {
    words.assignedValues.push(
      ...node.children.filter(child => child.type !== 'do_group').map(textOf),
    )
  }
  for (const child of node.children) collect(child, words)
}

function hasParseError(node: TsNode): boolean {
  return node.type === 'ERROR' || node.children.some(hasParseError)
}

function wordsFromTree(command: string): ShellWords | null {
  const root = getParserModule()?.parse(command, PARSE_TIMEOUT_MS)
  if (!root || hasParseError(root)) return null
  const words = emptyWords()
  collect(root, words)
  return words
}

function wordsFromTokens(command: string): ShellWords {
  const parsed = tryParseShellCommand(command, name => `$${name}`)
  const words = emptyWords()
  if (!parsed.success) {
    words.commands = command
      .split(/[;&|\n]+/)
      .map(part => part.split(/[\s'"`()<>]+/).filter(Boolean))
    return words
  }
  let current: string[] = []
  let isRedirect = false
  for (const token of parsed.tokens) {
    const word =
      typeof token === 'string'
        ? token
        : 'pattern' in token
          ? token.pattern
          : null
    if (word !== null) {
      if (isRedirect) words.redirectTargets.push(word)
      else current.push(word)
      isRedirect = false
      continue
    }
    const operator = typeof token === 'object' && 'op' in token ? token.op : ''
    isRedirect = REDIRECT_OPERATORS.has(operator)
    if (isRedirect) continue
    words.commands.push(current)
    current = []
  }
  words.commands.push(current)
  return words
}

function separateStatements(command: string): string {
  return command
    .replace(/\\/g, '/')
    .replace(/`([\s\S])/g, '$1')
    .replace(/[\n{}]/g, ';')
    .replace(/[,@]/g, ' ')
}

export function readShellWords(command: string, shell: ShellKind): ShellWords {
  if (shell === 'powershell')
    return wordsFromTokens(separateStatements(command))
  return wordsFromTree(command) ?? wordsFromTokens(command)
}
