# Turn record

At the end of a turn in which the agent changed files or ran commands, ccz shows a short record of what was done. It is built from the tool calls and their results, not from what the model says. The model never sees it.

```
* Changed 3 files (+42 -7) · ran 5 commands · last check: bun test passed · checked
    src/utils/turnRecord.ts (+40 -0)
    src/screens/REPL.tsx (+2 -7)
    docs/features/turn-record.md
```

## What it shows

- Files changed by Edit, Write, NotebookEdit or MultiEdit calls that succeeded. Paths are relative to the project folder. A file outside the project keeps its full path.
- Lines added and removed per file, where the tool result carries a patch. The counts are the sum of every edit made to the file in the turn. A file with an edit that has no patch (a notebook edit, for example) is listed without counts.
- How many shell commands ran (Bash and PowerShell) and how many failed.
- The last command that looks like a check: a test, build, lint or type check command.
- A verdict, in one word.

Calls made through ExecuteExtraTool are counted by the tool they wrap.

Up to 8 files are listed. The rest are summed as "and N more".

## The verdict

| Word | Colour | Meaning |
|------|--------|---------|
| checked | success | The last check command passed, and it ran after the last file change. |
| failed | error | The last check command failed. |
| unchecked | warning | Files changed and no check command is known to have passed after the last change. |

A check that ran before the last edit does not count for that edit.

A check whose exit status is hidden is reported as "ran, exit status hidden" and does not count as passed. This covers `|| true`, `|| :`, `|| echo`, `; true`, a Bash command piped into another program without `pipefail`, and a command sent to the background.

A turn with commands only and no check command has no verdict. A turn with no file changes and no commands shows nothing.

## The note

The record gains one line when the tool calls of the turn show something that can make work look more finished than it is:

```
    Note: edited 2 test files, 1 placeholder added
```

| Fact | When it is reported |
|------|---------------------|
| edited N test files | An edit tool call that succeeded changed or created a file whose path looks like a test: a folder named `test`, `tests`, `__tests__`, `spec` or `specs`, a name with `.test.`, `.spec.`, `_test.` or `_spec.`, or a name that starts with `test_`. |
| deleted N test files | A shell command that succeeded starts a part with `rm`, `del`, `unlink`, `Remove-Item` or `git rm` and names such a path. |
| N test commands changed to skip or filter tests | A test command has a skip or filter marker that no earlier test command in the turn had: `--skip`, `-k`, `-t`, `.only`, `--testNamePattern`, `--grep`, `--filter`, `--ignore`, `--deselect`, `--exclude`, `|| true`. The first test command of a turn is never reported. |
| N placeholders added | The new text of an edit has more of these than the text it replaced: `TODO`, `FIXME`, `not implemented` (also `NotImplemented`), `pass  # placeholder`. A Write call is compared with nothing, so a placeholder that was already in the file is counted again. |

The note states facts. It does not say the work is wrong. Adding a new test to a test file is reported as an edit of a test file, like any other. The note never blocks anything and does not change the verdict.

The same facts are added as warnings to the evidence note that ccz attaches to a helper agent's report, so the agent that asked for the work reads them. That note is built in `src/utils/agentEvidence.ts`, which also counts calls made through ExecuteExtraTool by the tool they wrap.

These are text rules. They can miss a test file with an unusual name, and a file deleted by a script is not seen.

## Which commands count as a check

The decision is made from the command text. A command counts when one of its parts (split on `&&`, `||`, `;` and `|`) either starts with a known check program (`tsc`, `pytest`, `vitest`, `jest`, `eslint`, `mypy`, `ruff`, `phpunit`, `rspec`) or has one of these words among its first arguments: `test`, `tests`, `lint`, `build`, `typecheck`, `type-check`, `check`, `precheck`, `clippy`, `vet`. A suffix such as `lint:fix` is accepted. Examples: `bun test`, `npm run build`, `cargo test`, `go test ./...`, `python -m pytest`.

Parts that start with a reading or file program (`grep`, `cat`, `ls`, `git`, `cd`, `rm` and similar) never count. The lists are named constants at the top of `src/utils/turnRecord.ts`.

This is a text rule. It can miss a project's own check script with an unusual name, and it cannot tell whether the check covered the files that changed.

## Switching it off

The setting `turnRecord` in `settings.json` controls it. The default is `true`.

```json
{ "turnRecord": false }
```

## Print mode

Print mode is opt-in, so programs that read the stream are not surprised by a new line. Set `CCZ_TURN_RECORD_STREAM=1`. Then, with `-p --output-format stream-json --verbose` and the setting on, ccz emits one extra line after the result of each turn that had activity:

```json
{"type":"system","subtype":"turn_record","record":{"files":[{"path":"src/a.ts","added":2,"removed":1}],"fileCount":1,"hiddenFileCount":0,"linesAdded":2,"linesRemoved":1,"commandCount":1,"failedCommandCount":0,"lastCheck":{"command":"bun test","outcome":"passed"},"verdict":"checked"},"uuid":"...","session_id":"..."}
```

`outcome` is `passed`, `failed` or `unknown`. The record has a `note` field when there is a note. Other output formats do not include it, and the result line stays the last message used for the exit code.

## Where the code lives

- `src/utils/turnRecord.ts`: `buildTurnRecord` (the pure function), `messagesOfLastTurn`, `findCheckCommand` and the text helpers.
- `src/utils/__tests__/turnRecord.test.ts`: unit tests.
- `src/utils/finishedLookSignals.ts`: the pattern lists and detectors for the note. Tests are in `src/utils/__tests__/finishedLookSignals.test.ts`.
- `src/utils/messages.ts`: `createTurnRecordMessage`, a system message with subtype `turn_record`. System messages of this kind are not sent to the model.
- `src/components/messages/SystemTextMessage.tsx`: `TurnRecordMessage` draws the block.
- `src/screens/REPL.tsx`: adds the message when a turn ends.
- `src/cli/print.ts`: `emitTurnRecord` for print mode.
- `src/utils/settings/types.ts`: the `turnRecord` setting.
