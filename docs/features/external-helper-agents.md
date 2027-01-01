# External helper agents

An external helper agent is a helper that is carried out by another command-line program instead of a ccz helper loop. The main model calls it through the Agent tool like any other helper. ccz starts the program, sends it the task, and returns what the program printed as the helper's report.

Use it to hand a task to a different coding agent's non-interactive mode, or to any program that reads a task on standard input and prints an answer.

## How to switch it on

There is no global switch. The feature is off until you add an agent file with `runner: command` to your own user agents folder, `~/.zaniicode/agents/`. A managed policy agent file and the `--agents` flag are also accepted.

Example, `~/.zaniicode/agents/second-opinion.md`:

```markdown
---
name: second-opinion
description: Sends a task to another command-line agent and returns its answer. Use for an independent second review.
runner: command
command: other-agent-cli
args:
  - --non-interactive
  - --quiet
timeoutMs: 600000
maxOutputChars: 50000
---
This text is not sent to the program. Only the task from the model is.
```

`other-agent-cli` is a placeholder. Put the program you want there. ccz ships no presets for any product.

## Fields

| Field | Meaning | Default | Limit |
|-------|---------|---------|-------|
| `runner` | Must be `command`. | none | |
| `command` | The program to start. A name on the PATH or a full path. | required | no line breaks |
| `args` | A list of fixed arguments. | empty | text or numbers, no line breaks |
| `timeoutMs` | Time limit for one run. | 600000 (10 minutes) | 3600000 (60 minutes) |
| `maxOutputChars` | How much standard output is kept. | 50000 | 500000 |

A file with a wrong value is not loaded. `ccz doctor` lists it with the reason. A refused plugin agent file is written to the debug log.

## What happens on a run

1. ccz builds the command from `command` and `args` only.
2. The command line goes through the Bash permission check (see below).
3. ccz starts the program directly, without a shell, in the project folder.
4. The task text is written to the program's standard input, then standard input is closed.
5. Standard output is collected up to `maxOutputChars`. Anything past the limit is dropped and the report says how much.
6. The output is returned as the helper's report, followed by a note written by ccz.

The note says the work was done by an external program, that ccz did not observe it, and that files may have changed without ccz seeing the edits. The parent model is told to check the changed files and run the checks itself.

The run counts as failed, and the parent gets an error that says so, when the program exits with a non-zero code, passes the time limit, cannot be started, is refused permission, or prints nothing. The error includes the reason and the last 4000 characters of standard error. An empty result is never returned as a success.

Cancelling the parent turn stops the program and every process it started.

## Security rules

- Only your own config may name a program. A `runner` field is honoured from the user agents folder, a managed policy, or the `--agents` flag. An agent file from a project folder, a local project file, or a plugin that has a `runner` field is not loaded at all and is reported as an error. A cloned repository cannot make ccz start a program. Agents sent over the SDK control channel after startup are refused too.
- The task text never reaches the command line. It is passed on standard input only, so the model cannot add arguments or shell syntax.
- No shell is used. The program is started directly with the argument list from the file.
- Every run is checked like a Bash command. The exact command line is sent through the same permission decision the Bash tool uses, so deny rules, ask rules, the permission prompt and the auto mode classifier all apply. To skip the prompt, add an allow rule such as `Bash(other-agent-cli --non-interactive --quiet)`.
- If the Bash tool is not available to the caller, or if your settings require every command to run in the sandbox, the helper is refused. An external program cannot be sandboxed by ccz.
- The program receives the same environment a Bash command receives. The existing scrubbing rules apply (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`, and the managed run rule that removes other providers' keys). No extra keys are passed.
- The program's output is treated as untrusted text. Control tags in it are escaped before the parent model reads it.

## Limits

- One run is one task in, one answer out. There is no follow-up message to the same helper and no background mode.
- `isolation`, `tools`, `model` and the other helper fields have no effect on a runner agent. The text under the frontmatter is not sent to the program.
- On Windows, `command` must be a real executable. A `.cmd` or `.bat` wrapper cannot be started without a shell. Point `command` at the `.exe`, or at `node` with the script path as the first argument.
- ccz cannot see which files the program read or changed, and cannot apply its own permission rules to what the program does once it runs.

## Where the code lives

- `packages/builtin-tools/src/tools/AgentTool/externalRunner.ts`: validation, the trust rule, building the command, the output cut and the failure report. Pure functions.
- `packages/builtin-tools/src/tools/AgentTool/runExternalProgram.ts`: starts the program, pipes the task, enforces the time limit and cancellation.
- `packages/builtin-tools/src/tools/AgentTool/externalHelperAgent.ts`: the permission check and the report.
- `packages/builtin-tools/src/tools/AgentTool/loadAgentsDir.ts` and `src/utils/plugins/loadPluginAgents.ts`: read the fields when agent files load.
- `src/utils/agentEvidence.ts`: the note added to the report.
- Tests: `packages/builtin-tools/src/tools/AgentTool/__tests__/externalRunner.test.ts`.
