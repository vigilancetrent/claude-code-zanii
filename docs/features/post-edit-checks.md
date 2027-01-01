# Post-edit checks

ccz can run a lint command and a test command after every file edit. When one of them fails, the model is told, with the output, so it can fix the problem in the same turn.

## Switching it on

Set `postEditChecks` in `settings.json`. It is off until you set it. Either key may be left out.

```json
{
  "postEditChecks": {
    "lint": "bun run lint",
    "test": "bun test"
  }
}
```

## What happens

ccz turns the two commands into a PostToolUse hook on the four edit tools: Edit, Write, NotebookEdit and MultiEdit. The hook is added after your own PostToolUse hooks. Lint runs before test.

- A check that exits with code 0 stays silent.
- A check that exits with any other code is reported to the model. The message holds the command, the exit code, and stdout and stderr together.
- Output longer than 4,000 characters is cut at the start. The end is kept, because that is where lint and test tools print their summary. The message says how many characters were left out.

The edit itself is not undone. The message is feedback, and the model decides what to do next.

## Your own hooks are not affected

The rule above applies only to the hooks that ccz builds from `postEditChecks`. A hook you wrote under `hooks` in settings keeps the normal exit code rules: code 2 sends stderr to the model, and any other non-zero code is shown to you only. This holds even when your hook runs the same command text as a check.

## Limits

- The commands run after every edit, so keep them fast. A check that runs longer than the hook time limit (10 minutes) is cancelled and reports nothing.
- `disableAllHooks`, `allowManagedHooksOnly` and the plugin-only policy for hooks switch the checks off with the other settings hooks.

## Repeat guard for failing calls

Separately from this setting, the turn guards count a tool call that fails several times in a row with the same tool name and the same input, whatever the error text says. The model is warned at 3 failures, gets a last warning at 5, and the turn stops at 6. A different call in between starts the count again, and so does an edit that worked in the same step. A call made through ExecuteExtraTool is counted as the tool it wraps. The setting `"turnGuards": false` switches this off with the other turn guards.

## Where the code lives

- `src/utils/hooks/postEditChecks.ts`: `withPostEditChecks` builds the hook and marks it, `postEditCheckFeedback` writes the message, `keepTail` cuts long output.
- `src/utils/hooks/hooksConfigSnapshot.ts`: adds the checks to the hook settings.
- `src/utils/hooks.ts`: the command hook runner asks `postEditCheckFeedback` before it applies the normal exit code rules.
- `src/utils/hooks/__tests__/postEditChecks.test.ts`: tests.
- `src/query/turnGuards.ts`: the repeat guard. Tests are in `src/query/__tests__/turnGuards.test.ts`.
- `src/utils/settings/types.ts`: the `postEditChecks` setting.
