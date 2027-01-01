import { EXECUTE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/ExecuteTool/constants.js'

export type ToolUseBlock = {
  type?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
}
export type ToolCall = {
  id: string
  name: string
  input: Record<string, unknown>
}
export type ObservedCall = ToolCall & { failed: boolean }

export type FinishedLookSignals = {
  editedTestFiles: string[]
  deletedTestFiles: string[]
  narrowedTestCommands: string[]
  placeholdersAdded: number
}

const EDIT_TOOL_NAMES = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])
const COMMAND_TOOL_NAMES = new Set(['Bash', 'PowerShell'])

const TEST_FILE_PATH =
  /(^|\/)(tests?|__tests__|specs?)\/|[._]test\.|[._]spec\.|(^|\/)test_[^/]*$/i
const TEST_COMMAND =
  /(^|\s)(tests?|pytest|jest|vitest|rspec|phpunit|mocha|unittest)(:[\w:-]+)?(\s|$)/i
const COMMAND_SEPARATOR = /&&|\|\||[;|\n]/
const DELETE_COMMAND = /^(rm|del|unlink|Remove-Item|git\s+rm)\s/i
const TEST_FILTER_MARKERS: RegExp[] = [
  /--skip\b/,
  /(^|\s)-[kt]\s/,
  /\.only\b/,
  /--testNamePattern\b/,
  /--(grep|filter|ignore|deselect|exclude)\b/,
  /\|\|\s*(true|:)(\s|$)/,
]
const PLACEHOLDER =
  /\bTODO\b|\bFIXME\b|not[ _]?implemented|pass\s+#\s*placeholder/gi
const PLACEHOLDER_WORDS_THAT_NEED_CAPITALS = /^(todo|fixme)$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function unwrapToolCall(block: ToolUseBlock): ToolCall | null {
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

export function isTestFile(path: string): boolean {
  return TEST_FILE_PATH.test(path.replaceAll('\\', '/'))
}

function placeholderCount(text: string): number {
  return (text.match(PLACEHOLDER) ?? []).filter(
    found =>
      !PLACEHOLDER_WORDS_THAT_NEED_CAPITALS.test(found) ||
      found === found.toUpperCase(),
  ).length
}

export function addsPlaceholder(oldText: string, newText: string): boolean {
  return placeholderCount(newText) > placeholderCount(oldText)
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function placeholdersAddedBy(call: ToolCall): number {
  const { input } = call
  const changes: [unknown, unknown][] = Array.isArray(input.edits)
    ? input.edits
        .filter(isRecord)
        .map(edit => [edit.old_string, edit.new_string])
    : [
        [
          input.old_string,
          input.new_string ?? input.content ?? input.new_source,
        ],
      ]
  return changes.filter(([oldText, newText]) =>
    addsPlaceholder(textOf(oldText), textOf(newText)),
  ).length
}

function filterMarkersIn(command: string): string[] {
  return TEST_FILTER_MARKERS.filter(marker => marker.test(command)).map(
    marker => marker.source,
  )
}

export function narrowsTests(
  earlierTestCommands: string[],
  command: string,
): boolean {
  if (earlierTestCommands.length === 0) return false
  const seenBefore = new Set(earlierTestCommands.flatMap(filterMarkersIn))
  return filterMarkersIn(command).some(marker => !seenBefore.has(marker))
}

function deletedTestFilesIn(command: string): string[] {
  return command
    .split(COMMAND_SEPARATOR)
    .map(part => part.trim())
    .filter(part => DELETE_COMMAND.test(part))
    .flatMap(part => part.split(/\s+/).slice(1))
    .map(token => token.replace(/^['"]|['"]$/g, ''))
    .filter(token => !token.startsWith('-') && isTestFile(token))
}

export function collectFinishedLookSignals(
  calls: ObservedCall[],
): FinishedLookSignals {
  const editedTestFiles = new Set<string>()
  const deletedTestFiles = new Set<string>()
  const narrowedTestCommands = new Set<string>()
  const testCommands: string[] = []
  let placeholdersAdded = 0
  for (const call of calls) {
    if (EDIT_TOOL_NAMES.has(call.name) && !call.failed) {
      const path = call.input.file_path ?? call.input.notebook_path
      if (typeof path === 'string' && isTestFile(path))
        editedTestFiles.add(path)
      placeholdersAdded += placeholdersAddedBy(call)
    }
    const command = call.input.command
    if (!COMMAND_TOOL_NAMES.has(call.name) || typeof command !== 'string')
      continue
    if (!call.failed)
      for (const path of deletedTestFilesIn(command)) deletedTestFiles.add(path)
    if (!TEST_COMMAND.test(command)) continue
    if (narrowsTests(testCommands, command))
      narrowedTestCommands.add(command.replace(/\s+/g, ' ').trim())
    testCommands.push(command)
  }
  return {
    editedTestFiles: [...editedTestFiles],
    deletedTestFiles: [...deletedTestFiles],
    narrowedTestCommands: [...narrowedTestCommands],
    placeholdersAdded,
  }
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function finishedLookFacts(signals: FinishedLookSignals): string[] {
  const facts: string[] = []
  if (signals.editedTestFiles.length > 0)
    facts.push(`edited ${counted(signals.editedTestFiles.length, 'test file')}`)
  if (signals.deletedTestFiles.length > 0)
    facts.push(
      `deleted ${counted(signals.deletedTestFiles.length, 'test file')}`,
    )
  if (signals.narrowedTestCommands.length > 0)
    facts.push(
      `${counted(signals.narrowedTestCommands.length, 'test command')} changed to skip or filter tests`,
    )
  if (signals.placeholdersAdded > 0)
    facts.push(`${counted(signals.placeholdersAdded, 'placeholder')} added`)
  return facts
}

export function finishedLookNote(signals: FinishedLookSignals): string | null {
  const facts = finishedLookFacts(signals)
  return facts.length > 0 ? `Note: ${facts.join(', ')}` : null
}
