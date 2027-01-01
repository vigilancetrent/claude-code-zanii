import React from 'react';
import { Text } from '@anthropic/ink';
import { z } from 'zod/v4';
import { TOOL_SUMMARY_MAX_LENGTH } from 'src/constants/toolLimits.js';
import type { ToolResultBlockParam, ToolUseContext, ValidationResult } from 'src/Tool.js';
import { buildTool } from 'src/Tool.js';
import {
  MONITOR_DEFAULT_TIMEOUT_MS,
  MONITOR_MAX_TIMEOUT_MS,
  MONITOR_MIN_TIMEOUT_MS,
  resolveMonitorTimeoutMs,
  spawnMonitorTask,
} from 'src/tasks/LocalShellTask/monitorTask.js';
import { bashToolHasPermission } from '../BashTool/bashPermissions.js';
import type { PermissionResult } from 'src/utils/permissions/PermissionResult.js';
import { lazySchema } from 'src/utils/lazySchema.js';
import { truncate } from 'src/utils/format.js';
import { getTaskOutputPath } from 'src/utils/task/diskOutput.js';
import {
  MONITOR_MAX_EVENTS_PER_WINDOW,
  MONITOR_MAX_LINES_PER_EVENT,
  MONITOR_RATE_WINDOW_MS,
} from 'src/tasks/LocalShellTask/monitorEventBatcher.js';
import { logEvent } from 'src/services/analytics/index.js';

import { MONITOR_TOOL_NAME } from './constants.js';

const inputSchema = lazySchema(() =>
  z.strictObject({
    command: z
      .string()
      .describe(
        'The shell command to run as a long-running monitor. Should produce streaming output (e.g., tail -f, watch, polling loops).',
      ),
    description: z
      .string()
      .describe(
        'Clear, concise description of what this monitor watches. It appears in every notification and in the background tasks UI.',
      ),
    timeout_ms: z
      .number()
      .min(MONITOR_MIN_TIMEOUT_MS)
      .optional()
      .describe(
        `Stop the monitor after this many milliseconds. Default ${MONITOR_DEFAULT_TIMEOUT_MS}, capped at ${MONITOR_MAX_TIMEOUT_MS}. You are notified at expiry and can start it again.`,
      ),
  }),
);
type InputSchema = ReturnType<typeof inputSchema>;
export type MonitorInput = z.infer<InputSchema>;

const outputSchema = lazySchema(() =>
  z.object({
    taskId: z.string(),
    outputFile: z.string(),
    timeoutMs: z.number().optional(),
  }),
);
type OutputSchema = ReturnType<typeof outputSchema>;
export type MonitorOutput = z.infer<OutputSchema>;

export const MonitorTool = buildTool({
  name: MONITOR_TOOL_NAME,
  searchHint: 'start long-running background monitor for streaming events',
  maxResultSizeChars: 10_000,
  strict: true,

  get inputSchema(): InputSchema {
    return inputSchema();
  },
  get outputSchema(): OutputSchema {
    return outputSchema();
  },

  async description() {
    return 'Start a long-running background monitor';
  },
  async prompt() {
    return `Start a background monitor. Each line the command prints to stdout is an event: you keep working and each event arrives as a notification, even while you are idle. Events come from the command, not from the user.

Pick the tool by how many notifications you need:
- One ("tell me when the build finishes") → use Bash with run_in_background and a command that exits when the condition is true, e.g. \`until grep -q "Ready" dev.log; do sleep 0.5; done\`.
- One per occurrence ("tell me every time an ERROR appears") → Monitor with a command that keeps running (\`tail -f\`, a \`while true\` poll loop).
- One per occurrence until a known end → Monitor with a command that prints lines and then exits.

Examples:
- Each matching log line: command="tail -f app.log | grep --line-buffered -E 'ERROR|FATAL'", description="errors in app.log"
- Poll a service: command="while true; do curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:3000/health || echo down; sleep 10; done | grep --line-buffered -v '^200$'", description="health endpoint not returning 200"

Rules:
- Filter to the lines you would act on. Never stream a raw log: a monitor that sends more than ${MONITOR_MAX_EVENTS_PER_WINDOW} notifications in ${MONITOR_RATE_WINDOW_MS / 1000} seconds is stopped automatically.
- In a poll loop, print only when the state changes, not on every check: keep the last value in a variable and \`echo\` only when the new one differs.
- Silence is not success. The filter must match failure states too (crash, error, exit), not only the good outcome.
- Every pipe stage must flush per line: \`grep\` needs \`--line-buffered\`, \`awk\` needs \`fflush()\`. Do not pipe into \`head\`.
- In poll loops, survive a failed request (\`curl ... || true\`). Poll remote APIs every 30 seconds or slower, local checks every 0.5 to 1 second.
- Only stdout produces events. Stderr goes to the output file with a [stderr] prefix. Add \`2>&1\` to a command whose errors you need as events. If the command exits with an error, the last output is sent to you with the failure notice.
- Lines printed close together arrive in one notification (at most one notification per second, ${MONITOR_MAX_LINES_PER_EVENT} lines each). The full output is always in the output file, readable with Read.
- Do not use Monitor for commands that need interactive input.
- The monitor stops when the command exits (the exit is reported), when timeout_ms passes (default ${MONITOR_DEFAULT_TIMEOUT_MS / 60000} minutes, at most ${MONITOR_MAX_TIMEOUT_MS / 60000} minutes), or when you stop the task. After an expiry notice, start it again if the watch is still needed.`;
  },

  isConcurrencySafe() {
    return true;
  },

  isReadOnly() {
    // Monitor executes shell commands which may have side effects
    return false;
  },

  toAutoClassifierInput(input: MonitorInput) {
    return `Monitor: ${input.command}`;
  },

  async checkPermissions(input: MonitorInput, context: ToolUseContext): Promise<PermissionResult> {
    // Reuse bash permission checking for the underlying command
    return bashToolHasPermission({ command: input.command }, context);
  },

  userFacingName() {
    return MONITOR_TOOL_NAME;
  },

  getActivityDescription(input: MonitorInput) {
    if (!input?.description) {
      return 'Starting monitor';
    }
    return `Monitoring: ${truncate(input.description, TOOL_SUMMARY_MAX_LENGTH)}`;
  },

  async validateInput(input: MonitorInput): Promise<ValidationResult> {
    if (!input.command || input.command.trim() === '') {
      return {
        result: false,
        message: 'Monitor command cannot be empty.',
        errorCode: 1,
      };
    }
    if (!input.description || input.description.trim() === '') {
      return {
        result: false,
        message: 'Monitor description cannot be empty.',
        errorCode: 2,
      };
    }
    return { result: true };
  },

  async call(input: MonitorInput, context: ToolUseContext) {
    const { command, description } = input;
    const { abortController, setAppState, toolUseId, agentId } = context;

    logEvent('tengu_monitor_tool_used', {});

    const handle = await spawnMonitorTask(
      { command, description, timeoutMs: input.timeout_ms, toolUseId, agentId },
      { abortController, getAppState: context.getAppState, setAppState },
    );

    const outputFile = getTaskOutputPath(handle.taskId);

    return {
      data: {
        taskId: handle.taskId,
        outputFile,
        timeoutMs: resolveMonitorTimeoutMs(input.timeout_ms),
      },
    };
  },

  renderToolUseMessage(input: MonitorInput, { verbose }) {
    const desc = truncate(input.description || input.command, 80);
    return `Monitor: ${desc}`;
  },

  mapToolResultToToolResultBlockParam(content: MonitorOutput, toolUseId: string): ToolResultBlockParam {
    return {
      tool_use_id: toolUseId,
      type: 'tool_result',
      content: `Monitor started (task ${content.taskId}). Each stdout line will arrive as a notification, so do not poll or sleep to wait for it. It expires in ${Math.round((content.timeoutMs ?? MONITOR_DEFAULT_TIMEOUT_MS) / 1000)} seconds. Output file: ${content.outputFile}`,
    };
  },

  renderToolResultMessage(output: MonitorOutput) {
    return (
      <Text>
        Monitor started (task {output.taskId}). Output: {output.outputFile}
      </Text>
    );
  },
});
