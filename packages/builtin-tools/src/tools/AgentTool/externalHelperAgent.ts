import type { CanUseToolFn } from 'src/hooks/useCanUseTool.js'
import { findToolByName, type ToolUseContext } from 'src/Tool.js'
import type { AssistantMessage } from 'src/types/message.js'
import { externalProgramNote } from 'src/utils/agentEvidence.js'
import { getCwd } from 'src/utils/cwd.js'
import { AbortError } from 'src/utils/errors.js'
import { subprocessEnv } from 'src/utils/subprocessEnv.js'
import { shouldUseSandbox } from '../BashTool/shouldUseSandbox.js'
import { BASH_TOOL_NAME } from '../BashTool/toolName.js'
import {
  buildRunnerCommand,
  type ExternalRunner,
  formatFailureReport,
  mayNameAProgram,
  untrustedRunnerError,
} from './externalRunner.js'
import { runExternalProgram } from './runExternalProgram.js'
import { scanAgentOutput } from './scanAgentOutput.js'

export type ExternalHelperRequest = {
  agentType: string
  source: string
  runner: ExternalRunner
  task: string
  toolUseContext: ToolUseContext
  canUseTool: CanUseToolFn
  assistantMessage: AssistantMessage
}

type TextBlock = { type: 'text'; text: string }

export const NO_EXTERNAL_PROGRAM_USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  server_tool_use: null,
  service_tier: null,
  cache_creation: null,
}

async function refusalForCommand(
  commandLine: string,
  request: ExternalHelperRequest,
): Promise<string | undefined> {
  const { toolUseContext, canUseTool, assistantMessage, agentType } = request
  const bashTool = findToolByName(toolUseContext.options.tools, BASH_TOOL_NAME)
  if (!bashTool)
    return 'the Bash tool is not available here, so the command cannot go through the Bash permission check'
  const bashInput = {
    command: commandLine,
    description: `Run external helper agent "${agentType}"`,
    dangerouslyDisableSandbox: true,
  }
  if (shouldUseSandbox(bashInput))
    return 'commands must run in the sandbox here, and an external helper cannot be sandboxed'
  const decision = await canUseTool(
    bashTool,
    bashInput,
    toolUseContext,
    assistantMessage,
    toolUseContext.toolUseId ?? `agent_${assistantMessage.message.id}`,
  )
  if (decision.behavior !== 'allow')
    return decision.message || 'the command was not approved'
  const approvedCommand = decision.updatedInput?.command
  if (approvedCommand !== undefined && approvedCommand !== commandLine)
    return 'the command was changed during approval, and an external helper only runs the exact command in its agent file'
  return undefined
}

export async function runExternalHelperAgent(
  request: ExternalHelperRequest,
): Promise<TextBlock[]> {
  const { agentType, source, runner, task, toolUseContext } = request
  if (!mayNameAProgram(source)) throw new Error(untrustedRunnerError(source))
  const command = buildRunnerCommand(runner)
  const refusal = await refusalForCommand(command.commandLine, request)
  if (refusal !== undefined)
    throw new Error(
      formatFailureReport({
        agentType,
        commandLine: command.commandLine,
        failure: { kind: 'denied', message: refusal },
        stderrTail: '',
      }),
    )
  const result = await runExternalProgram({
    file: command.file,
    args: command.args,
    input: task,
    cwd: getCwd(),
    env: subprocessEnv(),
    timeoutMs: runner.timeoutMs,
    maxOutputChars: runner.maxOutputChars,
    signal: toolUseContext.abortController.signal,
  })
  if (result.status === 'cancelled') throw new AbortError()
  if (result.status === 'failed')
    throw new Error(
      formatFailureReport({
        agentType,
        commandLine: command.commandLine,
        failure: result.failure,
        stderrTail: result.stderrTail,
      }),
    )
  return [
    { type: 'text', text: scanAgentOutput(result.output) },
    { type: 'text', text: externalProgramNote(command.commandLine) },
  ]
}
