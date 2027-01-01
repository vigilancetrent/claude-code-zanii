# The /harness command, server setup checks and learned skill review

This page covers four things that ccz could already do but that had no command.

## /harness

`/harness` shows the harness settings in one table. Each row has the setting name, its current value, its default and one line on what it does.

```
/harness                                    show the table
/harness set maxSubagentDepth 2             change one setting
/harness set completionChecks.evidence true
/harness set postEditChecks.test "bun test"
/harness set toolResultMaxChars.Grep 20000
/harness set subprocessEnvKeep OPENAI_API_KEY,HF_TOKEN
/harness reset maxSubagentDepth             remove it so the default applies
```

`set` and `reset` write to your user settings file only. The value is checked against the settings schema before it is saved. A bad value gives an error that names the setting and says what it needs, and nothing is written.

Settings that hold several parts are set with dotted names. `completionChecks` and `postEditChecks` have fixed parts. `toolResultMaxChars` takes a tool name after the dot.

The table shows the value in effect after all settings files are merged. A project or policy file can still override what you set here.

`/harness` refuses `permissions`, `hooks` and `env`. Use `/permissions`, `/hooks` and `/update-config` for those. It also refuses any setting that is not in its list.

Settings covered: `bashOutputMaxChars`, `taskOutputMaxChars`, `toolResultMaxChars`, `maxEffortLevel`, `autoCompactWindow`, `subagentDelegation`, `maxSubagentDepth`, `maxConcurrentSubagents`, `planModel`, `sideTaskModel`, `repoMap`, `postEditChecks`, `turnRecord`, `completionChecks`, `trimToolResultsOnOverflow`, `autoModeBatchReview`, `harnessMarker`, `mcpToolTimeoutMs`, `toolCallTimeoutMs`, `memoryExtractionEveryTurns`, `resumeInterruptedSessions`, `goalContinuation`, `subprocessEnvKeep`.

The command is always available. It changes nothing until you run `set` or `reset`.

### Adding a setting

Add one entry to `HARNESS_SETTINGS` in `src/commands/harness/descriptors.ts`: name, type, default and description. The table, `set`, `reset` and validation all read that list. A test checks that every entry names a field of the settings schema.

### Code

| File | Purpose |
|---|---|
| `src/commands/harness/index.ts` | Command registration. |
| `src/commands/harness/descriptors.ts` | The list of settings and the refused names. |
| `src/commands/harness/harnessSettings.ts` | Argument parsing, dotted names, value parsing, schema validation, the table. |
| `src/commands/harness/harness.ts` | Reads and writes the settings file. |

## Server check after /provider add

`/provider add <name> <url> [model]` still saves the server first. It then asks the server once for its model list, with a time limit of 8 seconds, and prints one of these:

- Reachable, and how many models the server lists.
- Reachable, but the chosen model is not in the list, with the models it does list.
- Not reachable, and why: connection refused, the key was refused (HTTP 401 or 403), another HTTP status, or a timeout.

The server stays saved in every case. The fuller check is still `ccz provider-doctor <name>`.

Code: `src/commands/providerServerCheck.ts`, which reuses `src/cli/handlers/providerDoctor.ts`.

## Entering a server key without showing it

A key typed as `key=<key>` stays on the prompt line and in the prompt history. There are two ways to avoid that.

- `/provider-key <name>` opens a hidden input for the key of a saved server. The key is never printed. After saving, the server is checked again.
- `/provider add <name> <url> [model] key=env:MY_VARIABLE` reads the key from an environment variable.

When `/provider add` is given no key and the server cannot be reached, the reply points to `/provider-key`.

`/provider` is a text command that also runs in print mode, so it cannot open an input dialog itself. That is why the hidden input is a separate command.

Code: `src/commands/provider-key/`, `src/commands/provider.ts`.

## /remember and /skillify

Both skills were registered only for an internal user type. They use no internal service, so they are now registered for everyone.

- `/remember` reviews auto memory and proposes what to move to `CLAUDE.md` or `CLAUDE.local.md`. It proposes only and changes nothing without your approval. It is listed when auto memory is on.
- `/skillify` turns the process of the current session into a skill file, after asking you questions and showing the file before saving.

Code: `src/skills/bundled/remember.ts`, `src/skills/bundled/skillify.ts`.

## Skill learning: review before anything becomes active

Skill learning stays off until you run `/skill-learning start`. Two things changed in how it behaves once it is on.

1. Learned skills, commands and agents are no longer written into `.claude/` or the ccz config folder by themselves. Each one is saved as a pending item under `<config folder>/skill-learning/pending/`. Nothing in that folder is loaded.
2. The confidence of a learned pattern rises only when the evidence has a confirmed successful outcome. A failure lowers it. An unknown or missing outcome leaves it unchanged, so repetition alone no longer makes a pattern confident.

Review pending items:

```
/skill-learning review               list pending items with a short preview
/skill-learning review approve <id>  write the item to its target and make it active
/skill-learning review reject <id>   drop it and do not suggest it again
```

Approval refuses to overwrite an existing file and refuses a target outside a `skills`, `commands` or `agents` folder.

`/skill-learning evolve --generate` is unchanged. It is a command you run yourself and it writes skills directly.

Code: `src/services/skillLearning/pendingArtifacts.ts` (the queue), `runtimeObserver.ts` and `skillGapStore.ts` (they queue in place of writing), `instinctStore.ts` (`outcomeConfidenceDelta`), `src/commands/skill-learning/skill-learning.ts` (the `review` subcommand).

## Tests

```bash
bun test src/commands/harness
bun test src/commands/__tests__/providerServerCheck.test.ts
bun test src/services/skillLearning
```

The provider tests pass a fake `fetch`. None of them calls a real server.
