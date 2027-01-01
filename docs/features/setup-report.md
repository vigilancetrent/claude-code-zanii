# Setup report

Two commands show what ccz will send to a model, without reading code. Both only read settings and the environment. Neither calls a model server.

## `ccz setup-report`

Prints the setup that the current settings select.

```
ccz setup-report
ccz setup-report --json
ccz setup-report --model qwen4-35b
```

It reports:

- Provider and model, and where each came from (flag, environment, settings).
- The server host. Only the host and port are printed, never a key or a full address.
- Prompt style, lean or full, and the reason: a `CCZ_PROMPT` override, a server profile, or the model name.
- System prompt size in characters, an estimated token count, and the size of each section. A section is named by its first line.
- Tools loaded at start, largest first, with the size of each description plus schema and a total. In lean mode these are the shortened lean definitions.
- Deferred tools, which the model finds through tool search: count and names.
- Context window and output limit for the model, and where each value came from.
- Effort level in effect.

Example:

```
Provider: openai (settings modelType)
Server host: gpu.example.com:8000
Model: qwen4-35b (settings env OPENAI_MODEL)
Prompt style: lean (OPENAI_MODEL qwen4-35b matches an open model name)
Context window: 32768 tokens (model list from the server)
Output limit: 8192 tokens (environment OPENAI_MAX_TOKENS)
Effort: medium (default for this model)

System prompt: 3597 characters, about 899 tokens, 4 sections
  1310  You are Claude Code Zanii, a coding agent in the user's termi...
  1204  Environment
   826  Memory
   257  Scratchpad Directory

Tools loaded at start: 14, 15401 characters, about 3850 tokens
  2866  AskUserQuestion
  2581  Grep
  1270  Bash
  ...

Deferred tools (found through tool search): 25
  Agent, CronCreate, CronDelete, ...
```

`--json` prints the same data as one JSON object with the keys `provider`, `model`, `promptStyle`, `systemPrompt`, `loadedTools`, `deferredTools`, `contextWindow`, `outputLimit` and `effort`.

## `ccz --dump-system-prompt`

Prints the exact system prompt text for the selected provider and model. It now ships in the release build. It reads the provider settings from the user settings file, so it prints the lean prompt when lean mode applies. Add `--model <name>` to print the prompt for another model.

The output can contain your memory notes and folder paths. Read it before you share it.

## Limits

- Tools from MCP servers are not counted, because the report does not connect to them.
- Token counts are estimates (characters divided by four).
- The report covers the system prompt. Project instructions (`CLAUDE.md`) and git status travel in the first messages and are not included.
- The lean or full choice follows `OPENAI_MODEL`, as a session does. `--model` changes the reported model and sizes but not that choice.

## Where the code lives

- `src/cli/handlers/setupReport.ts`: pure functions that build and format the report.
- `src/cli/handlers/setupReportInput.ts`: reads settings, the environment, the prompt and the tool list.
- `src/cli/handlers/__tests__/setupReport.test.ts`: tests.
- `src/main.tsx`: the `setup-report` subcommand.
- `src/entrypoints/cli.tsx`: the `--dump-system-prompt` fast path.
- `scripts/defines.ts`: `DUMP_SYSTEM_PROMPT` in the release build list.

Both commands are always available. They change nothing about a normal session.
