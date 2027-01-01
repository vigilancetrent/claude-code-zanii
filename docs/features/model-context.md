# Model context: what the model reads, and its budget

Every request sends the system prompt and the descriptions of the loaded tools. This page lists each part with its size, says which tool guidance was cleaned up, and explains the size limits that a test enforces.

## The rule for tool guidance

Guidance about one tool lives in that tool's own description. The system prompt keeps only guidance about how two or more tools relate, and habits that apply across the whole session.

The list of tools that can be called directly is built in one place, `getToolCallingRules` in `src/constants/prompts.ts`. It names the tools that are really loaded (`CORE_TOOLS` in `src/constants/tools.ts` plus tools marked always-load, through `isDeferredTool`). It states the rule for deferred tools once. When tool search is off, every tool is loaded and the bullet is left out.

These text changes apply to every model. There is no switch, because they remove errors.

## Text that changed

### System prompt, "System" section (`src/constants/prompts.ts`)

Before, two bullets:

> Your tool list has two categories: core tools (Read, Edit, Write, Bash, Glob, Grep, Agent, WebFetch, WebSearch, Skill, SearchExtraTools, ExecuteExtraTool) which are always loaded — call them directly. Additional tools (deferred tools, MCP tools, skills) are NOT in your tool list and must be discovered via SearchExtraTools first, then invoked via ExecuteExtraTool. SearchExtraTools and ExecuteExtraTool are core tools in your tool list right now — do NOT use Bash, Glob, or any other tool to find them. Call SearchExtraTools or ExecuteExtraTool directly like you would call Read or Bash. Before telling the user a capability is unavailable, search for it. Only state something is unavailable after SearchExtraTools returns no match.

> IMPORTANT — tool priority: When a task can be done by a core tool, use that core tool directly — never wrap it through ExecuteExtraTool. However, when <available-deferred-tools> or <system-reminder> lists a deferred tool that is relevant to the task (e.g., TeamCreate, CronCreate, SendMessage), you MUST use ExecuteExtraTool to invoke it — that is the ONLY way to call deferred tools. The rule is: core tools for core tasks, ExecuteExtraTool for deferred tools. Examples: use Bash for commands (not ExecuteExtraTool with "Bash"); but use ExecuteExtraTool({"tool_name": "TeamCreate", "params": {...}}) when the user asks to create a team.

After, one bullet (the list of names is generated):

> These tools are in your tool list. Call them directly, never through ExecuteExtraTool: (names of the loaded tools). Every other tool, such as TeamCreate, CronCreate and most MCP tools, is deferred: it is not in your tool list. Deferred tools are named in <available-deferred-tools> or <system-reminder> messages. Call one in two steps, which is the only way to call it: SearchExtraTools to find it, then ExecuteExtraTool({"tool_name": "<name>", "params": {...}}) to run it. Do not look for SearchExtraTools or ExecuteExtraTool with Bash or Glob, they are in your tool list. Before telling the user a capability is unavailable, search for it. Only state something is unavailable after SearchExtraTools returns no match.

What this fixes: the old list was shorter than the real one. It said skills are found through SearchExtraTools, while the Skill tool is loaded. It gave SendMessage as an example of a deferred tool, while SendMessage is loaded.

### System prompt, "Using your tools" section (`src/constants/prompts.ts`)

Before, the first bullet started with:

> Core tools (Read, Edit, Write, Glob, Grep, Bash, Agent, WebFetch, WebSearch, AskUserQuestion, NotebookEdit, TaskCreate, TaskUpdate, TaskList, TaskGet, TodoWrite, Skill, CronCreate, CronDelete, CronList, Config, LSP, MCPTool) can be called directly as needed.

After: the sentence is gone. The bullet starts with "Prefer dedicated tools over Bash equivalents" as before. CronCreate, CronDelete, CronList, Config and MCPTool are not in `CORE_TOOLS`, so they are not loaded at start and the sentence was wrong.

### Sentences removed from the system prompt, and where each is still stated

| Removed sentence | Still stated in |
|---|---|
| "Core tools (...) can be called directly as needed." | The generated list in the "System" section. |
| "SearchExtraTools and ExecuteExtraTool are core tools in your tool list right now" and "Call SearchExtraTools or ExecuteExtraTool directly like you would call Read or Bash." | ExecuteExtraTool description: "a first-class core tool that is always loaded and available". Both names are in the generated list. A short form stays in the new bullet. |
| "When a task can be done by a core tool, use that core tool directly — never wrap it through ExecuteExtraTool." and the example "use Bash for commands (not ExecuteExtraTool with "Bash")" | ExecuteExtraTool description: "Core tools ... are always in your tool list — call them directly, NOT through ExecuteExtraTool." A short form stays in the new bullet. |
| "you MUST use ExecuteExtraTool to invoke it — that is the ONLY way to call deferred tools. The rule is: core tools for core tasks, ExecuteExtraTool for deferred tools." | It repeated the bullet above it. The rule is now stated once. Also in the SearchExtraTools description: "Deferred tools CANNOT be called directly." |
| The example `ExecuteExtraTool({"tool_name": "TeamCreate", "params": {...}})` "when the user asks to create a team" | SearchExtraTools and ExecuteExtraTool descriptions both carry full examples. The call shape stays in the new bullet. |

Nothing else was removed. Guidance that exists in one place only was not moved.

### SearchExtraTools description (`packages/builtin-tools/src/tools/SearchExtraToolsTool/prompt.ts`)

Before:

> LOW PRIORITY — only use this tool when no core tool can accomplish the task. Core tools (Read, Edit, Write, Bash, Glob, Grep, Agent, WebFetch, WebSearch, Skill) are always available and should be used directly.

After:

> When a tool already in your tool list can do the task, call that tool directly. Search here when none can, when the task names a deferred tool, and always before telling the user a capability is unavailable.

The old text told the model to avoid the search. The system prompt told it to search before saying something is unavailable. The new text says both in one instruction.

Before:

> If ExecuteExtraTool fails, do NOT re-search for the same tool — it will loop. Stop and tell the user what failed.

After:

> If a search finds nothing, try different keywords once, then do the task another way with the tools you have.
> If ExecuteExtraTool fails, do NOT re-search for the same tool, it will loop. Read the error. Fix the parameters if they were wrong. Otherwise do the task another way, and tell the user what failed only when no other way is left.

The old text told the model to stop. The system prompt says "Be persistent and do not stop unless needed". The new text keeps the loop warning and sends the model to another approach.

### ExecuteExtraTool description (`packages/builtin-tools/src/tools/ExecuteTool/prompt.ts`)

Before:

> If this tool returns an error, do NOT retry or re-search. Tell the user what failed and suggest alternatives.

After:

> If this tool returns an error, do NOT re-search for the same tool, it will loop. Read the error. Fix the parameters if they were wrong. Otherwise do the task another way, and tell the user what failed only when no other way is left.

### Error hint for a tool that was never loaded (`src/services/tools/toolExecution.ts`, `buildSchemaNotSentHint`)

Before, the hint told the model to search and then call the tool directly, which the prompt forbids. It also said the task tools must be discovered first, which is not true, and pointed to a document that does not exist:

> Tool "X" is deferred-loading and needs to be discovered before use. When using OpenAI-compatible models (DeepSeek, Ollama, etc.), follow these steps: 1. First discover the tool with SearchExtraTools: SearchExtraTools("select:X") 2. Then call X tool ...

After:

> Tool "X" is a deferred tool. Its parameters were not loaded, so this call guessed them.
> Call it in two steps:
> 1. SearchExtraTools({"query": "select:X"}) to see its parameters.
> 2. ExecuteExtraTool({"tool_name": "X", "params": {...}}) to run it.

The lean prompt (`src/constants/leanPrompt.ts`) was not changed. It does not repeat these contradictions.

### Effect on size

Measured the same way as the budget below. The full system prompt went from 31,325 to 30,595 characters. The tools loaded in full mode went from 68,778 to 69,123 characters, because the two tool descriptions now carry the fuller failure instruction. The lean prompt and lean tools did not change.

## The context budget

`src/constants/contextBudget.json` holds the largest allowed size, in characters, for five things:

| Key | What it limits |
|---|---|
| `fullSystemPromptChars` | The full system prompt. |
| `leanSystemPromptChars` | The lean system prompt. |
| `fullToolsChars` | All tools loaded at start in full mode (description plus parameter schema). |
| `leanToolsChars` | All tools loaded at start in lean mode. |
| `largestToolChars` | The largest single tool, in either mode. |

The test `src/cli/handlers/__tests__/contextBudgetLimits.test.ts` measures the real sizes and fails when one passes its limit. The message names the item, says by how much it grew, and says the fix: shorten the text, or raise the limit in `contextBudget.json` in the same change. Each limit was set to the measured size plus about 3 percent.

### How the sizes are measured

The test and the report use the same measurement, so the limits and the tables below match.

- Each mode is measured in its own clean process, started by `scripts/context-report.ts`.
- Build feature flags are all off, as they are under `bun test`. The shipped build switches many flags on, so a real session loads more tools and a few more prompt sections than the tables show. Run `ccz setup-report` to see the numbers for a real setup.
- The process uses an empty settings folder and an empty working folder. Your own settings, memory notes, skills, MCP servers and `CLAUDE.md` files are not counted.
- Provider and model switches from the environment are removed. Full mode is the default provider. Lean mode is `CLAUDE_CODE_USE_OPENAI=1` with `CCZ_PROMPT=lean`.
- The numbers below were measured on Windows. Other systems load a different shell tool, so their sizes differ a little.
- No model is called.

### Commands

```bash
bun run context:report
```

Prints the tables and rewrites the block below in this page. Add `--json` to print the raw report and leave the page alone.

### Where the code lives

- `scripts/context-report.ts`: starts the clean processes, prints, writes this page.
- `src/cli/handlers/contextBudget.ts`: budget check, tables, page update.
- `src/cli/handlers/contextPurposes.ts`: the one-line note for each section and tool.
- `src/cli/handlers/setupReport.ts` and `setupReportInput.ts`: the measurement itself, shared with `ccz setup-report`.
- `src/constants/contextBudget.json`: the limits.

## Current sizes

Do not edit between the two markers. `bun run context:report` rewrites it.

<!-- context-report:start -->

### Full prompt: system prompt

30595 characters in 12 sections.

| Section | Characters | What it is for |
|---|---:|---|
| You are an interactive agent that helps users with software ... | 834 | Says what the agent is, plus the security and URL rules. |
| System | 2960 | How output, permissions, reminders, hooks and compaction work, and how loaded and deferred tools are called. |
| Doing tasks | 7012 | Habits for coding work: read first, keep changes small, verify, report honestly. |
| Executing actions with care | 2832 | Which actions need the user to confirm first. |
| Using your tools | 612 | Rules that span several tools: dedicated tools before the shell, search before saying unknown, keep a task list. |
| Communication style | 2668 | How to write updates and the final answer. |
| Corrections | 5078 | When to correct itself, how to deliver the asked scope, and when stopping is allowed. |
| __SYSTEM_PROMPT_DYNAMIC_BOUNDARY__ | 34 | Marker between the shared cached part and the part that differs per session. |
| Session-specific guidance | 573 | Guidance that depends on the tools of this session, such as sub-agents and skills. |
| auto memory | 6621 | How to read and write notes that last across sessions. |
| Environment | 1214 | Working folder, platform, date and model name. |
| When working with tool results, write down any important inf... | 157 | Reminder to note important facts from tool results, because old results are cleared. |

### Full prompt: tools loaded at start

21 tools, 69123 characters (description plus parameter schema).

| Tool | Characters | What it is for |
|---|---:|---|
| Bash | 11197 | Run a shell command. |
| TodoWrite | 9739 | Keep the task list for the session. |
| PowerShell | 7458 | Run a PowerShell command on Windows. |
| Agent | 5968 | Hand a task to a sub-agent. |
| AskUserQuestion | 4097 | Ask the user a question with answer options. |
| Grep | 3736 | Search file contents. |
| SearchExtraTools | 2900 | Find a deferred tool by name or keyword. |
| SendMessage | 2430 | Send a message to another agent. |
| WebSearch | 2423 | Search the web. |
| Read | 2420 | Read a file, image, PDF or notebook. |
| EnterPlanMode | 2306 | Switch to planning before a larger change. |
| ExecuteExtraTool | 2148 | Run a deferred tool that a search found. |
| ExitPlanMode | 1881 | Show the plan and ask the user to approve it. |
| Edit | 1822 | Replace exact text in a file. |
| WebFetch | 1794 | Read a web page. |
| Skill | 1587 | Load the instructions of a skill. |
| NotebookEdit | 1453 | Change a cell of a Jupyter notebook. |
| Write | 1241 | Create a file or replace its whole content. |
| TaskOutput | 1133 | Read the output of a background task. |
| Glob | 910 | Find files by name pattern. |
| TaskStop | 480 | Stop a background task. |

### Lean prompt: system prompt

3304 characters in 2 sections.

| Section | Characters | What it is for |
|---|---:|---|
| You are Claude Code Zanii, a coding agent in the user's term... | 2127 | The whole lean prompt: identity, how to work, what needs a yes first, how to answer. |
| Environment | 1177 | Working folder, platform, date and model name. |

### Lean prompt: tools loaded at start

14 tools, 15401 characters (description plus parameter schema).

| Tool | Characters | What it is for |
|---|---:|---|
| AskUserQuestion | 2866 | Ask the user a question with answer options. |
| Grep | 2581 | Search file contents. |
| Bash | 1270 | Run a shell command. |
| Edit | 1200 | Replace exact text in a file. |
| Write | 1034 | Create a file or replace its whole content. |
| Read | 907 | Read a file, image, PDF or notebook. |
| MultiEdit | 894 | Make several replacements in one file in one call. |
| TodoWrite | 874 | Keep the task list for the session. |
| Glob | 784 | Find files by name pattern. |
| ExitPlanMode | 717 | Show the plan and ask the user to approve it. |
| TaskOutput | 685 | Read the output of a background task. |
| SearchExtraTools | 618 | Find a deferred tool by name or keyword. |
| ExecuteExtraTool | 528 | Run a deferred tool that a search found. |
| Skill | 443 | Load the instructions of a skill. |

<!-- context-report:end -->
