import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'
import { isAbsolute, relative } from 'path'
import { COMMAND_TOOLS, EDIT_TOOLS } from './agentEvidence.js'

type ToolBlock = {
  type?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  is_error?: boolean
}

export type TurnMessage = {
  type?: string
  isMeta?: boolean
  toolUseResult?: unknown
  message?: { content?: unknown }
}

export type TurnRecordFile = { path: string; added?: number; removed?: number }
export type CheckOutcome = 'passed' | 'failed' | 'unknown'
export type TurnVerdict = 'checked' | 'failed' | 'unchecked'

export type TurnRecord = {
  files: TurnRecordFile[]
  fileCount: number
  hiddenFileCount: number
  linesAdded: number
  linesRemoved: number
  commandCount: number
  failedCommandCount: number
  lastCheck?: { command: string; outcome: CheckOutcome }
  verdict?: TurnVerdict
}

type LineCounts = { added: number; removed: number }
type ToolCall = { id: string; name: string; input: Record<string, unknown> }
type CheckRun = { command: string; outcome: CheckOutcome; position: number }

export const MAX_LISTED_FILES = 8
const MAX_CHECK_LABEL_CHARS = 60
const TOKENS_SEARCHED_FOR_CHECK = 4

const CHECK_PROGRAMS = new Set([
  'tsc',
  'pytest',
  'vitest',
  'jest',
  'eslint',
  'mypy',
  'ruff',
  'phpunit',
  'rspec',
])
const CHECK_SUBCOMMAND =
  /^(tests?|lint|build|type-?check|check|precheck|clippy|vet)(:[\w:-]+)?$/
const PROGRAMS_THAT_ARE_NOT_CHECKS = new Set([
  'grep',
  'rg',
  'cat',
  'ls',
  'echo',
  'find',
  'sed',
  'head',
  'tail',
  'git',
  'cd',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'test',
])
const SEGMENT_SEPARATOR = /&&|\|\||[;|\n]/
const EXIT_STATUS_OVERRIDDEN = /(\|\||;)\s*(true|:|echo\b|exit 0)/
const SINGLE_PIPE = /(?<!\|)\|(?!\|)/
const ENVIRONMENT_ASSIGNMENT = /^\w+=/

function blocksOf(message: TurnMessage): ToolBlock[] {
  const content = message.message?.content
  return Array.isArray(content) ? (content as ToolBlock[]) : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isHumanPrompt(message: TurnMessage): boolean {
  return (
    message.type === 'user' &&
    !message.isMeta &&
    message.toolUseResult === undefined
  )
}

export function messagesOfLastTurn<T extends TurnMessage>(messages: T[]): T[] {
  return messages.slice(messages.findLastIndex(isHumanPrompt) + 1)
}

function unwrapToolCall(block: ToolBlock): ToolCall | null {
  if (block.type !== 'tool_use' || !block.name) return null
  const input = block.input ?? {}
  const id = block.id ?? ''
  if (block.name !== EXECUTE_TOOL_NAME) return { id, name: block.name, input }
  if (typeof input.tool_name !== 'string') return null
  return {
    id,
    name: input.tool_name,
    input: isRecord(input.params) ? input.params : {},
  }
}

function lineCountsOf(toolUseResult: unknown): LineCounts | undefined {
  if (!isRecord(toolUseResult)) return undefined
  const patch = toolUseResult.structuredPatch
  if (!Array.isArray(patch)) return undefined
  if (patch.length === 0 && toolUseResult.type === 'create')
    return typeof toolUseResult.content === 'string'
      ? { added: toolUseResult.content.split(/\r?\n/).length, removed: 0 }
      : undefined
  const lines = patch.flatMap(hunk =>
    isRecord(hunk) && Array.isArray(hunk.lines) ? hunk.lines : [],
  )
  const startingWith = (sign: string): number =>
    lines.filter(line => typeof line === 'string' && line.startsWith(sign))
      .length
  return { added: startingWith('+'), removed: startingWith('-') }
}

type ToolOutcomes = {
  failedIds: Set<string>
  lineCountsById: Map<string, LineCounts>
}

function readToolOutcomes(messages: TurnMessage[]): ToolOutcomes {
  const failedIds = new Set<string>()
  const lineCountsById = new Map<string, LineCounts>()
  for (const message of messages) {
    if (message.type !== 'user') continue
    const results = blocksOf(message).filter(
      block => block.type === 'tool_result' && block.tool_use_id,
    )
    for (const result of results)
      if (result.is_error) failedIds.add(result.tool_use_id ?? '')
    const counts = lineCountsOf(message.toolUseResult)
    const onlyResult = results.length === 1 ? results[0] : undefined
    if (counts && onlyResult?.tool_use_id && !onlyResult.is_error)
      lineCountsById.set(onlyResult.tool_use_id, counts)
  }
  return { failedIds, lineCountsById }
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}...` : text
}

function isCheckSegment(segment: string): boolean {
  const tokens = segment
    .trim()
    .split(/\s+/)
    .filter(token => !ENVIRONMENT_ASSIGNMENT.test(token))
    .slice(0, TOKENS_SEARCHED_FOR_CHECK)
  const program = tokens[0]?.split(/[\\/]/).at(-1) ?? ''
  if (CHECK_PROGRAMS.has(program)) return true
  if (PROGRAMS_THAT_ARE_NOT_CHECKS.has(program)) return false
  return tokens
    .slice(1)
    .some(token => CHECK_PROGRAMS.has(token) || CHECK_SUBCOMMAND.test(token))
}

export function findCheckCommand(command: string): string | null {
  const segment = command.split(SEGMENT_SEPARATOR).find(isCheckSegment)
  return segment
    ? clip(segment.replace(/\s+/g, ' ').trim(), MAX_CHECK_LABEL_CHARS)
    : null
}

function hidesExitStatus(call: ToolCall, command: string): boolean {
  if (call.input.run_in_background === true) return true
  if (EXIT_STATUS_OVERRIDDEN.test(command)) return true
  return (
    call.name === 'Bash' &&
    SINGLE_PIPE.test(command) &&
    !command.includes('pipefail')
  )
}

function displayPath(filePath: string, projectRoot: string): string {
  if (!isAbsolute(filePath)) return filePath.replaceAll('\\', '/')
  const fromRoot = relative(projectRoot, filePath)
  const isInsideProject =
    fromRoot !== '' && !fromRoot.startsWith('..') && !isAbsolute(fromRoot)
  return (isInsideProject ? fromRoot : filePath).replaceAll('\\', '/')
}

function verdictFor(
  hasChangedFiles: boolean,
  lastEditPosition: number,
  lastCheck: CheckRun | undefined,
): TurnVerdict | undefined {
  if (lastCheck?.outcome === 'failed') return 'failed'
  if (!hasChangedFiles && !lastCheck) return undefined
  const checkedLastEdit =
    lastCheck?.outcome === 'passed' && lastCheck.position > lastEditPosition
  return checkedLastEdit ? 'checked' : 'unchecked'
}

export function buildTurnRecord(
  turnMessages: TurnMessage[],
  projectRoot: string,
): TurnRecord | null {
  const { failedIds, lineCountsById } = readToolOutcomes(turnMessages)
  const countsByPath = new Map<string, LineCounts | undefined>()
  let commandCount = 0
  let failedCommandCount = 0
  let lastCheck: CheckRun | undefined
  let lastEditPosition = -1
  let position = 0

  for (const message of turnMessages) {
    if (message.type !== 'assistant') continue
    for (const block of blocksOf(message)) {
      const call = unwrapToolCall(block)
      if (!call) continue
      position += 1
      const failed = failedIds.has(call.id)
      if (EDIT_TOOLS.has(call.name) && !failed) {
        const filePath = call.input.file_path ?? call.input.notebook_path
        if (typeof filePath !== 'string') continue
        const path = displayPath(filePath, projectRoot)
        const counts = lineCountsById.get(call.id)
        const earlier = countsByPath.get(path)
        const isFirstEdit = !countsByPath.has(path)
        countsByPath.set(
          path,
          counts && (isFirstEdit || earlier)
            ? {
                added: (earlier?.added ?? 0) + counts.added,
                removed: (earlier?.removed ?? 0) + counts.removed,
              }
            : undefined,
        )
        lastEditPosition = position
      }
      if (COMMAND_TOOLS.has(call.name)) {
        const command = call.input.command
        if (typeof command !== 'string') continue
        commandCount += 1
        if (failed) failedCommandCount += 1
        const checkCommand = findCheckCommand(command)
        if (!checkCommand) continue
        const outcome: CheckOutcome = failed
          ? 'failed'
          : hidesExitStatus(call, command)
            ? 'unknown'
            : 'passed'
        lastCheck = { command: checkCommand, outcome, position }
      }
    }
  }

  if (countsByPath.size === 0 && commandCount === 0) return null

  const allFiles: TurnRecordFile[] = [...countsByPath].map(
    ([path, counts]) => ({
      path,
      ...counts,
    }),
  )
  return {
    files: allFiles.slice(0, MAX_LISTED_FILES),
    fileCount: allFiles.length,
    hiddenFileCount: Math.max(0, allFiles.length - MAX_LISTED_FILES),
    linesAdded: allFiles.reduce((sum, file) => sum + (file.added ?? 0), 0),
    linesRemoved: allFiles.reduce((sum, file) => sum + (file.removed ?? 0), 0),
    commandCount,
    failedCommandCount,
    ...(lastCheck
      ? {
          lastCheck: { command: lastCheck.command, outcome: lastCheck.outcome },
        }
      : {}),
    verdict: verdictFor(allFiles.length > 0, lastEditPosition, lastCheck),
  }
}

const CHECK_OUTCOME_WORDS: Record<CheckOutcome, string> = {
  passed: 'passed',
  failed: 'failed',
  unknown: 'ran, exit status hidden',
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function turnRecordHeadline(record: TurnRecord): string {
  const hasLineCounts = record.files.some(file => file.added !== undefined)
  const parts: string[] = []
  if (record.fileCount > 0)
    parts.push(
      `Changed ${plural(record.fileCount, 'file')}${hasLineCounts ? ` (+${record.linesAdded} -${record.linesRemoved})` : ''}`,
    )
  if (record.commandCount > 0)
    parts.push(
      `ran ${plural(record.commandCount, 'command')}${record.failedCommandCount > 0 ? ` (${record.failedCommandCount} failed)` : ''}`,
    )
  if (record.lastCheck)
    parts.push(
      `last check: ${record.lastCheck.command} ${CHECK_OUTCOME_WORDS[record.lastCheck.outcome]}`,
    )
  const headline = parts.join(' \u00B7 ')
  return headline.charAt(0).toUpperCase() + headline.slice(1)
}

export function turnRecordFileLine(file: TurnRecordFile): string {
  return file.added === undefined
    ? file.path
    : `${file.path} (+${file.added} -${file.removed ?? 0})`
}
