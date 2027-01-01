import {
  collectFinishedLookSignals,
  type FinishedLookSignals,
  type ObservedCall,
  unwrapToolCall,
} from './finishedLookSignals.js'

type ToolBlock = {
  type?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  is_error?: boolean
}

type EvidenceMessage = {
  type?: string
  message?: { content?: unknown }
}

export type RanCommand = { command: string; failed: boolean }

export type AgentEvidence = {
  editedFiles: string[]
  commands: RanCommand[]
  finishedLook?: FinishedLookSignals
}

export const EDIT_TOOLS = new Set([
  'Edit',
  'Write',
  'NotebookEdit',
  'MultiEdit',
])
export const COMMAND_TOOLS = new Set(['Bash', 'PowerShell'])
const MAX_COMMAND_CHARS = 120
const MAX_LISTED_FILES = 10
const MAX_LISTED_COMMANDS = 8

const CHECKS_PASSED =
  /\b(tests?|checks?|lint(er|ing)?|build|type ?check(s|ing)?|suite)\b[^.\n]{0,80}\b(pass(ed|es|ing)?|green|succeed(ed|s)?|clean|no errors?)\b[^.\n]{0,30}/gi
export const CONDITION_WORDS =
  /\b(only|unless|when|if|should|must|would|until|once)\b/i

function claimsChecksPassed(report: string): boolean {
  return (report.match(CHECKS_PASSED) ?? []).some(
    claim => !CONDITION_WORDS.test(claim),
  )
}

const CLAIMS_OWN_EDITS =
  /\bI(?:'ve| have)? (fixed|updated|edited|implemented|changed|added|created|wrote|modified|refactored|removed)\b/i

function blocksOf(message: EvidenceMessage): ToolBlock[] {
  const content = message.message?.content
  return Array.isArray(content) ? (content as ToolBlock[]) : []
}

function failedToolUseIds(messages: EvidenceMessage[]): Set<string> {
  const failed = new Set<string>()
  for (const message of messages) {
    if (message.type !== 'user') continue
    for (const block of blocksOf(message))
      if (block.type === 'tool_result' && block.is_error && block.tool_use_id)
        failed.add(block.tool_use_id)
  }
  return failed
}

function clip(command: string): string {
  const flat = command.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_COMMAND_CHARS
    ? `${flat.slice(0, MAX_COMMAND_CHARS)}...`
    : flat
}

export function collectEvidence(messages: EvidenceMessage[]): AgentEvidence {
  const failed = failedToolUseIds(messages)
  const editedFiles = new Set<string>()
  const commands: RanCommand[] = []
  const calls: ObservedCall[] = []
  for (const message of messages) {
    if (message.type !== 'assistant') continue
    for (const block of blocksOf(message)) {
      const call = unwrapToolCall(block)
      if (!call) continue
      const wasFailed = failed.has(call.id)
      calls.push({ ...call, failed: wasFailed })
      if (EDIT_TOOLS.has(call.name) && !wasFailed) {
        const path = call.input.file_path ?? call.input.notebook_path
        if (typeof path === 'string') editedFiles.add(path)
      }
      if (COMMAND_TOOLS.has(call.name)) {
        const command = call.input.command
        if (typeof command === 'string')
          commands.push({ command: clip(command), failed: wasFailed })
      }
    }
  }
  return {
    editedFiles: [...editedFiles],
    commands,
    finishedLook: collectFinishedLookSignals(calls),
  }
}

function finishedLookWarnings(signals: FinishedLookSignals): string[] {
  const warnings: string[] = []
  if (signals.editedTestFiles.length > 0)
    warnings.push(
      `This agent edited test files (${signals.editedTestFiles.length}): ${listed(signals.editedTestFiles, MAX_LISTED_FILES)}. Check that the tests still test what they did before.`,
    )
  if (signals.deletedTestFiles.length > 0)
    warnings.push(
      `This agent deleted test files (${signals.deletedTestFiles.length}): ${listed(signals.deletedTestFiles, MAX_LISTED_FILES)}.`,
    )
  if (signals.narrowedTestCommands.length > 0)
    warnings.push(
      `A test command was changed to skip or filter tests, compared with an earlier one: ${listed(
        signals.narrowedTestCommands.map(command => `\`${clip(command)}\``),
        MAX_LISTED_COMMANDS,
      )}. The full set of tests may not have run.`,
    )
  if (signals.placeholdersAdded > 0)
    warnings.push(
      `This agent added placeholder text (such as TODO or "not implemented") in ${signals.placeholdersAdded} ${signals.placeholdersAdded === 1 ? 'edit' : 'edits'}. Some of the work may be unfinished.`,
    )
  return warnings
}

function listed(items: string[], limit: number): string {
  const shown = items.slice(0, limit).join(', ')
  const more = items.length - limit
  return more > 0 ? `${shown}, and ${more} more` : shown
}

function warningsFor(evidence: AgentEvidence, report: string): string[] {
  const warnings: string[] = []
  const failedCommands = evidence.commands.filter(command => command.failed)
  const claimsPass = claimsChecksPassed(report)
  if (claimsPass && evidence.commands.length === 0)
    warnings.push(
      'The report says checks passed, but this agent ran no commands. Run the checks yourself before relying on it.',
    )
  if (claimsPass && failedCommands.length > 0)
    warnings.push(
      'The report says checks passed, but at least one command failed. See the list above.',
    )
  if (
    CLAIMS_OWN_EDITS.test(report) &&
    evidence.editedFiles.length === 0 &&
    evidence.commands.length === 0
  )
    warnings.push(
      'The report describes changes, but this agent edited no files and ran no commands.',
    )
  if (evidence.finishedLook)
    warnings.push(...finishedLookWarnings(evidence.finishedLook))
  return warnings
}

export function evidenceNote(
  evidence: AgentEvidence,
  report: string,
): string | null {
  const warnings = warningsFor(evidence, report)
  const hasActivity =
    evidence.editedFiles.length > 0 || evidence.commands.length > 0
  if (!hasActivity && warnings.length === 0) return null
  const commands = evidence.commands.map(
    ({ command, failed }) => `\`${command}\`${failed ? ' FAILED' : ''}`,
  )
  const lines = [
    'Recorded by ccz from the tool calls this agent made. The agent did not write this part.',
    ...(evidence.editedFiles.length > 0
      ? [
          `Files edited (${evidence.editedFiles.length}): ${listed(evidence.editedFiles, MAX_LISTED_FILES)}`,
        ]
      : []),
    ...(commands.length > 0
      ? [
          `Commands run (${commands.length}): ${listed(commands, MAX_LISTED_COMMANDS)}`,
        ]
      : []),
    ...warnings.map(warning => `Warning: ${warning}`),
  ]
  return `\n\n<agent-evidence>\n${lines.join('\n')}\n</agent-evidence>\n`
}

export function externalProgramNote(commandLine: string): string {
  const lines = [
    'Recorded by ccz. The helper did not write this part.',
    `This report is the output of an external program, not a ccz agent: \`${commandLine}\``,
    'ccz did not observe what that program did. Files may have changed without ccz seeing the edits, and none of its claims were checked.',
    'Before relying on the report, look at the changed files (for example with git status and git diff) and run the checks yourself.',
  ]
  return `\n\n<agent-evidence>\n${lines.join('\n')}\n</agent-evidence>\n`
}

export function unfinishedWorkReminder(
  messages: EvidenceMessage[],
): string | null {
  const { editedFiles, commands } = collectEvidence(messages)
  const lastCommand = commands.at(-1)
  if (editedFiles.length === 0 || !lastCommand?.failed) return null
  return `Before you finish: you edited files, and the last command you ran failed: \`${lastCommand.command}\`. Fix the cause and run it again. If it cannot pass, say in your report exactly what still fails and why. Do not report success.`
}
