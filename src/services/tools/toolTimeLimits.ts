import {
  AGENT_TOOL_NAME,
  LEGACY_AGENT_TOOL_NAME,
} from '@claude-code-best/builtin-tools/tools/AgentTool/constants.js'
import { ASK_USER_QUESTION_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/AskUserQuestionTool/prompt.js'
import { BASH_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/BashTool/toolName.js'
import { ENTER_PLAN_MODE_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/EnterPlanModeTool/constants.js'
import {
  EXIT_PLAN_MODE_TOOL_NAME,
  EXIT_PLAN_MODE_V2_TOOL_NAME,
} from '@claude-code-best/builtin-tools/tools/ExitPlanModeTool/constants.js'
import { MONITOR_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/MonitorTool/constants.js'
import { POWERSHELL_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/PowerShellTool/toolName.js'
import { REPL_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/REPLTool/constants.js'
import { SKILL_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SkillTool/constants.js'
import { SLEEP_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/SleepTool/prompt.js'
import { TASK_OUTPUT_TOOL_NAME } from '@claude-code-best/builtin-tools/tools/TaskOutputTool/constants.js'
import { WORKFLOW_TOOL_NAME } from '@claude-code-best/workflow-engine'

export const DEFAULT_MCP_TOOL_TIMEOUT_MS = 30 * 60 * 1000
export const MCP_TOOL_TIMEOUT_ENV_NAME = 'MCP_TOOL_TIMEOUT'
export const MCP_TOOL_TIMEOUT_SETTING_NAME = 'mcpToolTimeoutMs'
export const TOOL_CALL_TIMEOUT_SETTING_NAME = 'toolCallTimeoutMs'

const LONGEST_TIMER_DELAY_MS = 2_147_483_647
const MILLISECONDS_PER_SECOND = 1000

export const TOOLS_THAT_MANAGE_THEIR_OWN_TIME: ReadonlySet<string> = new Set([
  BASH_TOOL_NAME,
  POWERSHELL_TOOL_NAME,
  REPL_TOOL_NAME,
  AGENT_TOOL_NAME,
  LEGACY_AGENT_TOOL_NAME,
  SKILL_TOOL_NAME,
  WORKFLOW_TOOL_NAME,
  MONITOR_TOOL_NAME,
  SLEEP_TOOL_NAME,
  TASK_OUTPUT_TOOL_NAME,
  ASK_USER_QUESTION_TOOL_NAME,
  ENTER_PLAN_MODE_TOOL_NAME,
  EXIT_PLAN_MODE_TOOL_NAME,
  EXIT_PLAN_MODE_V2_TOOL_NAME,
])

export function parseTimeoutMs(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
    return undefined
  }
  const wholeMilliseconds = Math.floor(parsed)
  if (wholeMilliseconds <= 0) {
    return undefined
  }
  return Math.min(wholeMilliseconds, LONGEST_TIMER_DELAY_MS)
}

export function resolveMcpToolTimeoutMs(sources: {
  envValue: unknown
  settingValue: unknown
}): number {
  return (
    parseTimeoutMs(sources.envValue) ??
    parseTimeoutMs(sources.settingValue) ??
    DEFAULT_MCP_TOOL_TIMEOUT_MS
  )
}

export function resolveToolCallTimeoutMs(sources: {
  toolName: string
  settingValue: unknown
}): number | undefined {
  if (TOOLS_THAT_MANAGE_THEIR_OWN_TIME.has(sources.toolName)) {
    return undefined
  }
  return parseTimeoutMs(sources.settingValue)
}

function formatTimeoutSeconds(timeoutMs: number): number {
  return Math.max(1, Math.round(timeoutMs / MILLISECONDS_PER_SECOND))
}

export function formatMcpToolTimeoutMessage(call: {
  serverName: string
  toolName: string
  timeoutMs: number
}): string {
  return `MCP server "${call.serverName}" tool "${call.toolName}" timed out after ${formatTimeoutSeconds(call.timeoutMs)} seconds. The call may still be running on the server, so check its effect before you retry. The limit can be raised with the ${MCP_TOOL_TIMEOUT_SETTING_NAME} setting or the ${MCP_TOOL_TIMEOUT_ENV_NAME} environment variable (milliseconds).`
}

export function formatToolCallTimeoutMessage(call: {
  toolName: string
  timeoutMs: number
}): string {
  return `Tool "${call.toolName}" timed out after ${formatTimeoutSeconds(call.timeoutMs)} seconds. The call was asked to stop but may still be running, so check its effect before you retry. The limit can be raised with the ${TOOL_CALL_TIMEOUT_SETTING_NAME} setting (milliseconds).`
}

export async function runWithTimeLimit<Result>(
  run: () => Result | PromiseLike<Result>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeLimit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), timeoutMs)
  })
  try {
    return await Promise.race([Promise.resolve().then(run), timeLimit])
  } finally {
    clearTimeout(timer)
  }
}
