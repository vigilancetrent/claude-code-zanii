import { z } from 'zod/v4'
import type { ToolResultBlockParam } from '@anthropic-ai/sdk/resources/index.mjs'
import {
  buildTool,
  findToolByName,
  type Tool,
  type ToolDef,
  type ToolUseContext,
  type ToolResult,
  type Tools,
} from 'src/Tool.js'
import { lazySchema } from 'src/utils/lazySchema.js'
import { recordHarnessEvent } from 'src/utils/harnessEvents.js'
import { coerceToolInput } from 'src/utils/toolInputCoercion.js'
import { formatZodValidationError } from 'src/utils/toolErrors.js'
import {
  extractDiscoveredToolNames,
  isSearchExtraToolsEnabledOptimistic,
  isSearchExtraToolsToolAvailable,
} from 'src/utils/searchExtraTools.js'
import { DESCRIPTION, getPrompt } from './prompt.js'
import { EXECUTE_TOOL_NAME } from './constants.js'
import { closestToolNames } from '../SearchExtraToolsTool/missHelp.js'
import { isDeferredTool } from '../SearchExtraToolsTool/prompt.js'

export const inputSchema = lazySchema(() =>
  z.object({
    tool_name: z
      .string()
      .describe(
        'The exact name of the target tool to execute (e.g., "CronCreate", "mcp__server__action")',
      ),
    params: z
      .record(z.string(), z.unknown())
      .describe('The parameters to pass to the target tool'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>

export const outputSchema = lazySchema(() =>
  z.object({
    result: z.unknown(),
    blocks: z.unknown().optional(),
    tool_name: z.string(),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>
type ToolResultBlocks = Exclude<
  ToolResultBlockParam['content'],
  string | undefined
>

function contentBlocksOf(
  tool: Tools[number],
  data: unknown,
): ToolResultBlocks | undefined {
  try {
    const { content } = tool.mapToolResultToToolResultBlockParam(
      data as never,
      '',
    )
    const hasImage =
      Array.isArray(content) && content.some(block => block.type === 'image')
    return hasImage ? content : undefined
  } catch {
    return undefined
  }
}

const REMOTE_CONTROL_NOT_CONNECTED = 'Remote Control is not connected'
const SCHEDULED_TASKS_OFF =
  'scheduled tasks are switched off by CLAUDE_CODE_DISABLE_CRON'
const KNOWN_UNAVAILABLE_REASONS: Record<string, string> = {
  SendUserMessage: REMOTE_CONTROL_NOT_CONNECTED,
  SendUserFile: REMOTE_CONTROL_NOT_CONNECTED,
  PushNotification: REMOTE_CONTROL_NOT_CONNECTED,
  CronCreate: SCHEDULED_TASKS_OFF,
  CronDelete: SCHEDULED_TASKS_OFF,
  CronList: SCHEDULED_TASKS_OFF,
  LSP: 'no language server is connected',
}
const UNKNOWN_UNAVAILABLE_REASON =
  'it is switched off, or something it needs is not connected'

export function unavailableReason(toolName: string): string {
  return KNOWN_UNAVAILABLE_REASONS[toolName] ?? UNKNOWN_UNAVAILABLE_REASON
}

type ParsedParams =
  | { success: true; data: Record<string, unknown> }
  | { success: false; error: z.ZodError }

function parseTargetParams(
  tool: Tools[number],
  params: Record<string, unknown>,
): ParsedParams {
  const parsed = tool.inputSchema.safeParse(params) as ParsedParams
  if (parsed.success) return parsed
  const repaired = coerceToolInput(tool.inputSchema, params, false)
  if (!repaired) return parsed
  recordHarnessEvent('tool_input_repaired', tool.name)
  return tool.inputSchema.safeParse(repaired) as ParsedParams
}

export type Output = z.infer<OutputSchema>

export const ExecuteTool = buildTool({
  name: EXECUTE_TOOL_NAME,
  searchHint: 'execute run invoke call a deferred tool by name with parameters',
  maxResultSizeChars: 100_000,
  isConcurrencySafe() {
    return false
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  async description() {
    return DESCRIPTION
  },
  async prompt() {
    return getPrompt()
  },
  async call(input, context, canUseTool, parentMessage, onProgress) {
    const tools: Tools = context.options.tools ?? []

    const targetTool = findToolByName(tools, input.tool_name)
    if (!targetTool) {
      const closest = closestToolNames(
        input.tool_name,
        tools.map(tool => tool.name),
      )
      throw new Error(
        `Tool "${input.tool_name}" does not exist in this session, so nothing ran. Search again with other words using SearchExtraTools, or do the task with a tool you already have.${closest.length > 0 ? ` Closest tool names: ${closest.join(', ')}.` : ''}`,
      )
    }

    if (!targetTool.isEnabled()) {
      throw new Error(
        `Tool "${input.tool_name}" is not available in this session: ${unavailableReason(input.tool_name)}. Nothing ran. Use another tool for this task.`,
      )
    }

    if (
      isSearchExtraToolsEnabledOptimistic() &&
      isSearchExtraToolsToolAvailable(tools) &&
      isDeferredTool(targetTool)
    ) {
      const discovered = extractDiscoveredToolNames(context.messages)
      if (!discovered.has(input.tool_name)) {
        throw new Error(
          `Tool "${input.tool_name}" did not run because you have not looked it up yet. Call SearchExtraTools with "select:${input.tool_name}" to see its parameters, then call ExecuteExtraTool again.`,
        )
      }
    }

    const targetSchema = targetTool.inputSchema as
      | { safeParse?: (data: unknown) => unknown }
      | undefined
    if (targetSchema?.safeParse) {
      const parsed = parseTargetParams(targetTool, input.params)
      if (!parsed.success) {
        throw new Error(
          `${formatZodValidationError(input.tool_name, parsed.error)}\nNothing ran. Fix these parameters and call ExecuteExtraTool again with the same tool_name.`,
        )
      }
      input.params = parsed.data
    }

    if (targetTool.validateInput) {
      const validation = await targetTool.validateInput(
        input.params as Record<string, unknown>,
        context,
      )
      if (!validation.result) {
        throw new Error(
          `Invalid parameters for tool "${input.tool_name}": ${validation.message}\nNothing ran. Fix these parameters and call ExecuteExtraTool again with the same tool_name.`,
        )
      }
    }

    const permResult = await targetTool.checkPermissions?.(
      input.params as Record<string, unknown>,
      context,
    )
    if (permResult && permResult.behavior === 'deny') {
      throw new Error(
        `Permission denied for tool "${input.tool_name}": ${permResult.message ?? 'Permission denied'}\nNothing ran. Do not repeat this call. Use another tool, or tell the user what is blocked.`,
      )
    }

    // Delegate execution to the target tool
    const targetResult: ToolResult<unknown> = await targetTool.call(
      input.params as Record<string, unknown>,
      context,
      canUseTool,
      parentMessage,
      onProgress,
    )

    const blocks = contentBlocksOf(targetTool, targetResult.data)
    return {
      ...targetResult,
      data: {
        result: targetResult.data,
        tool_name: input.tool_name,
        ...(blocks && { blocks }),
      },
    }
  },
  /**
   * Decide as the tool that is about to run, not as this wrapper. Without
   * this, a rule such as `--allowedTools mcp__server__tool` never matched a
   * deferred tool, because the tool name being checked was ExecuteExtraTool,
   * and every deferred call asked for permission.
   */
  async checkPermissions(input, context) {
    const ask = (name: string) => ({
      behavior: 'passthrough' as const,
      message: `ExecuteExtraTool runs ${name}, which needs permission.`,
    })
    const target = findToolByName(context.options.tools ?? [], input.tool_name)
    if (!target) return ask(input.tool_name)

    // Loaded on use: the permission rules pull in most of the app, and this
    // tool is imported early by the tool registry.
    const { getAskRuleForTool, getDenyRuleForTool, toolAlwaysAllowedRule } =
      await import('src/utils/permissions/permissions.js')
    const permissionContext = context.getAppState().toolPermissionContext
    const denyRule = getDenyRuleForTool(permissionContext, target)
    if (denyRule) {
      return {
        behavior: 'deny' as const,
        message: `Permission to use ${target.name} has been denied.`,
        decisionReason: { type: 'rule' as const, rule: denyRule },
      }
    }
    // An explicit "always ask" rule for the target wins over an allow rule.
    if (getAskRuleForTool(permissionContext, target)) return ask(target.name)

    // The target's own check, for tools that allow or deny by their input.
    // Params are not schema-checked yet (call() does that), so a throw here
    // only means "ask".
    let own: Awaited<ReturnType<Tool['checkPermissions']>> | undefined
    try {
      own = await target.checkPermissions(
        input.params as Record<string, unknown>,
        context,
      )
    } catch {
      own = undefined
    }
    if (own?.behavior === 'deny') return own

    const allowRule = toolAlwaysAllowedRule(permissionContext, target)
    if (allowRule || own?.behavior === 'allow') {
      return {
        behavior: 'allow' as const,
        updatedInput: input,
        ...(allowRule && {
          decisionReason: { type: 'rule' as const, rule: allowRule },
        }),
      }
    }
    return ask(target.name)
  },
  renderToolUseMessage(input) {
    return `${input.tool_name}`
  },
  userFacingName() {
    return 'ExecuteExtraTool'
  },
  mapToolResultToToolResultBlockParam(content, toolUseID) {
    const { blocks, ...textResult } = content
    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content:
        (blocks as ToolResultBlocks | undefined) ?? JSON.stringify(textResult),
    }
  },
  // Output shape: { result: <inner tool output>, tool_name: string }.
  // Delegate rendering to the inner tool when it defines its own
  // renderToolResultMessage so deferred tools can show their own UI
  // (e.g. ArtifactTool displays its uploaded URL). Without this, the
  // ExecuteExtraTool tool_result row renders nothing below the tool_use
  // line. The inner tool expects its own input shape, so unwrap params.
  //
  // Inline the lookup rather than calling findToolByName — deferred tools
  // are matched by exact name (no aliases needed), and avoiding the
  // shared helper keeps this method resilient to src/Tool.js mocks in
  // co-located test files (process-global mock.module pollution).
  renderToolResultMessage(content, progressMessages, options) {
    const innerTool = options.tools.find(t => t.name === content.tool_name)
    if (!innerTool?.renderToolResultMessage) return null
    if (content.result == null || typeof content.result !== 'object')
      return null
    const innerInput = (options.input as { params?: unknown } | undefined)
      ?.params
    return innerTool.renderToolResultMessage(
      content.result as never,
      progressMessages,
      {
        ...options,
        input: innerInput,
      },
    )
  },
} satisfies ToolDef<InputSchema, Output>)
