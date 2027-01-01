# Tools that are easier to use correctly

Open-weight models make the same few mistakes with tools. They guess the parameters of a tool they have not looked up. They copy line numbers from Read output into an edit. They change tabs to spaces. This page lists what ccz does about each one.

Everything here is on by default and has no setting. The changes are bug fixes, or repairs that only run when a call would otherwise fail.

## Deferred tools

Deferred tools are not loaded at start. The model finds one with `SearchExtraTools` and runs it with `ExecuteExtraTool`.

### A failed ExecuteExtraTool call is now an error

Before, a call that could not run came back as a normal result, `{"result":null,"tool_name":"X"}`, with the reason in a separate user message. Nothing marked it as a failure.

Now each of these cases returns a tool result flagged as an error. The reason and the next step are in the result itself.

| Case | What the model reads |
|---|---|
| The tool does not exist | `Tool "X" does not exist in this session, so nothing ran. Search again with other words using SearchExtraTools, or do the task with a tool you already have. Closest tool names: A, B.` |
| The tool was not looked up | `Tool "X" did not run because you have not looked it up yet. Call SearchExtraTools with "select:X" to see its parameters, then call ExecuteExtraTool again.` |
| The tool is switched off | `Tool "X" is not available in this session: <reason>. Nothing ran. Use another tool for this task.` |
| The parameters do not fit the schema | The usual schema error, then `Nothing ran. Fix these parameters and call ExecuteExtraTool again with the same tool_name.` |
| The tool refuses the parameters | `Invalid parameters for tool "X": <reason>`, then the same line |
| Permission is denied | `Permission denied for tool "X": <reason>`, then `Nothing ran. Do not repeat this call. Use another tool, or tell the user what is blocked.` |

The reason for a switched-off tool is known for a few tools: Remote Control is not connected (SendUserMessage, SendUserFile, PushNotification), scheduled tasks are switched off by `CLAUDE_CODE_DISABLE_CRON` (the Cron tools), no language server is connected (LSP). For any other tool the text is "it is switched off, or something it needs is not connected".

The switched-off check now runs before the looked-up check, so the model is not sent to search for a tool it cannot use.

Parameters now get the same repair as a direct tool call before the schema check. A number sent as a string becomes a number.

The repeat guard and the Conductor tool history still treat the old `{"result":null` shape as a failure, and they also see the error flag on the new results.

### SearchExtraTools

- `discover:` queries now return a short description of each match as well as its parameters. The description is cut at 400 characters.
- A search with no match returns up to 8 tool names that look like the query, and says how to select one.
- A search for an MCP server name lists the tools of that server. This matters in lean mode, where the deferred list shows a server as `mcp__slack__* (7 tools)`. The query can be `slack`, `mcp__slack`, `mcp__slack__*` or the whole folded line, with or without `select:`. When the server has no more tools than `max_results`, the normal search runs and returns them with their parameters. The list is cut at 40 names.

### Parallel read-only calls

Read-only calls run in parallel. The check that decides this parsed the input without the repair step, so a call with a number sent as a string ran alone. The check now uses the same repair as the executor. Which tools may run in parallel has not changed.

## Editing

### Counting failures

Every failed Edit, MultiEdit or Write records a harness event `edit_failed` in `~/.zaniicode/harness-events.jsonl`. The detail is the tool, the cause and the model, for example `Edit not_found model=qwen3-coder`.

Causes: `not_found`, `not_unique`, `not_read`, `changed_since_read`, `other`.

An edit that needed one of the repairs below records `edit_repaired` with the repair and the model.

### Two repairs for old_string

These run only when `old_string` is not in the file and the older repairs (curly quotes, spaces at line ends) found nothing. Each one is used only when it gives exactly one place in the file.

1. Line numbers. The model copied the prefix that Read prints before each line, such as `12` and a tab. When every line of `old_string` has a prefix and the numbers count up by one, the prefixes are removed and the match is tried again. Prefixes are removed from `new_string` too when every line of it has one.
2. Indentation. The lines of `old_string` match whole lines of the file when leading whitespace is ignored. The edit is applied to that block, and `new_string` is re-indented to the indentation the file uses there. A line that is deeper than any line of `old_string` gets one more step of the file's own indentation for each extra level.

When a repair is used, the tool result ends with one line:

`Note: old_string matched after removing line numbers. Next time copy old_string exactly as it is in the file, without line numbers and with the same indentation.`

or the same line with `matched with different indentation`. MultiEdit names the edit, for example `edit 2 matched with different indentation`.

Limits: the two repairs are not combined. The permission dialog shows the strings as the model sent them, not the re-indented text.

### Read before edit

Edit, MultiEdit and Write already refuse to change an existing file that was not read in the session. The check is in the `call` step of each tool, and the message is `This file already exists and has not been read with the Read tool yet. Read it first, then make the change.` Creating a new file needs no read. This was not changed. Tests now cover it.

## Where the code lives

| Part | File |
|---|---|
| ExecuteExtraTool errors | `packages/builtin-tools/src/tools/ExecuteTool/ExecuteTool.ts` |
| Closest names, server listing | `packages/builtin-tools/src/tools/SearchExtraToolsTool/missHelp.ts` |
| Search result text | `packages/builtin-tools/src/tools/SearchExtraToolsTool/SearchExtraToolsTool.ts` |
| Input repair shared by the executor and the batchers | `src/utils/toolInputCoercion.ts`, `src/services/tools/concurrencySafety.ts` |
| Edit repairs | `packages/builtin-tools/src/tools/FileEditTool/editRepair.ts` |
| Edit failure events | `src/services/tools/editFailureEvents.ts` |

Tests are in the `__tests__` folder next to each file.
