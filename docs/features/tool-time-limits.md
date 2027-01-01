# Tool time limits

A tool call that hangs no longer stalls the session. When a limit is reached, the model receives a tool result flagged as an error, and it can decide what to do next.

## MCP tool calls

One MCP tool call may run for 30 minutes by default. The old default was about 27.8 hours.

The limit is chosen in this order:

1. The `MCP_TOOL_TIMEOUT` environment variable (milliseconds).
2. The `mcpToolTimeoutMs` setting (milliseconds).
3. The default, 1800000 (30 minutes).

A value that is zero, negative or not a number is ignored, and the next source is used.

```json
{
  "mcpToolTimeoutMs": 3600000
}
```

On timeout the model receives an error such as:

```
MCP server "files" tool "search" timed out after 1800 seconds. The call may still be running on the server, so check its effect before you retry. The limit can be raised with the mcpToolTimeoutMs setting or the MCP_TOOL_TIMEOUT environment variable (milliseconds).
```

## General limit for all tools

This limit is off by default. Set `toolCallTimeoutMs` to switch it on:

```json
{
  "toolCallTimeoutMs": 600000
}
```

When it is set, each tool call races against the limit. On timeout:

- The abort signal given to that tool call is triggered. Only that call is stopped. The rest of the turn carries on.
- The model receives an error result that names the tool, the seconds waited and the setting that raises the limit.

A tool that ignores its abort signal may keep running in the background. The error message says so.

The limit starts after permission is granted, so time spent on a permission prompt does not count.

MCP tools are covered by both limits. The shorter one wins. An MCP tool that asks the user a question mid-call (elicitation) is also covered, so leave room for that when you pick a value.

### Tools that are never limited

These tools manage their own time, run long by design, or wait for the user:

- Bash, PowerShell, REPL
- Agent (and the legacy Task name), Skill, Workflow
- Monitor, Sleep, TaskOutput
- AskUserQuestion, EnterPlanMode, ExitPlanMode

The list is the constant `TOOLS_THAT_MANAGE_THEIR_OWN_TIME`.

## Where the code lives

- `src/services/tools/toolTimeLimits.ts`: the exempt list, the functions that pick a limit, the timeout messages and the race helper.
- `src/services/tools/toolExecution.ts`: applies `toolCallTimeoutMs` around the single `tool.call` site.
- `src/services/mcp/client.ts`: `getMcpToolTimeoutMs` and the MCP timeout error.
- `src/utils/settings/types.ts`: the `mcpToolTimeoutMs` and `toolCallTimeoutMs` settings.
- `src/services/tools/__tests__/toolTimeLimits.test.ts`: tests.
