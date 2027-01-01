# Session search

`SessionSearch` is a read-only tool that lets the model search the text of earlier sessions of the current project. It is for recalling what was decided, which errors came up and what was already tried. For searching code, the model uses Grep.

## How to switch it on

It is on by default. There is no setting. It is a deferred tool: it is not in `CORE_TOOLS`, so the model finds it through `SearchExtraTools` and runs it through `ExecuteExtraTool`. It needs no permission prompt because it only reads.

## Input

| Field | Meaning |
|-------|---------|
| `query` | Text to look for. Required. Literal by default. Case is ignored. |
| `regex` | Set to true to treat `query` as a regular expression. Default false. |
| `limit` | Most matches to return. Default 20, maximum 50. |
| `sessionId` | Search one past session. Must be a session UUID. |
| `role` | `user` or `assistant`. With a role set, tool results are left out. |

## What it searches

Only the `*.jsonl` transcript files directly inside the current project's folder in the ccz config home (`getProjectDir`). The file of the running session is excluded. Subfolders, such as helper agent transcripts, are not searched.

Inside each transcript it looks at user text, assistant text and tool call inputs. Tool results are searched only when they are at most 4000 characters long. Meta rows and rows that are not user or assistant messages are skipped. A line that is not valid JSON is skipped.

## What it returns

For each match: session id, timestamp, role, where the match was found (`text`, `tool_input` or `tool_result`) and a snippet of at most 300 characters around the match. Matches are sorted newest first. If there are more matches than `limit`, the result says how many were not shown.

The result is wrapped in a `<past-session-content>` block with a line that says the content is data and not instructions. Every `<`, `>` and `&` in a snippet is escaped with `escapeXml`, so a tag stored in an old transcript cannot act as a harness control tag or close the block.

## Limits and errors

- ripgrep finds the matching lines, and only those lines are parsed. Whole files are never loaded into memory.
- The search stops after 2000 matches or 30 seconds. The result then says it stopped early.
- An invalid regular expression returns a clear error. The pattern is checked as a JavaScript regular expression first and is then run by ripgrep, so lookahead and lookbehind are not supported.
- If ripgrep is missing, the tool returns an error that says so.
- A `sessionId` that is not a UUID is rejected. No value from the model is used as a file path. Every file that ripgrep reports is checked to be a `.jsonl` file directly inside the project folder.

## Where the code lives

- `packages/builtin-tools/src/tools/SessionSearchTool/SessionSearchTool.ts`: tool definition and result text.
- `packages/builtin-tools/src/tools/SessionSearchTool/searchSessions.ts`: ripgrep call, line parsing, snippet, folder check.
- `packages/builtin-tools/src/tools/SessionSearchTool/prompt.ts`: tool name, prompt and block tag name.
- `packages/builtin-tools/src/tools/SessionSearchTool/__tests__/searchSessions.test.ts`: tests.
- Registration: `src/tools.ts` (`getAllBaseTools`).
