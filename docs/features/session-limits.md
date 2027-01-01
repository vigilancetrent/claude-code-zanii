# Session limits and stop-all

ccz can stop a session when it has spent too much, and one command stops everything the session started.

Nothing is limited by default, with two exceptions that are listed under "Defaults that changed".

## Session limits

Set any of these in `settings.json`. All are optional.

```json
{
  "sessionLimits": {
    "maxCostUsd": 5,
    "maxTokens": 2000000,
    "maxTurns": 60,
    "maxToolCalls": 200
  }
}
```

| Key | What it counts |
|---|---|
| `maxCostUsd` | US dollars spent in the session, all models, helper agents included. |
| `maxTokens` | Input plus output tokens in the session, cache reads and cache writes included, all models, helper agents included. |
| `maxTurns` | Model requests in one user turn. Requests made by helper agents during that turn count too. |
| `maxToolCalls` | Tool calls in one user turn. Calls made by helper agents during that turn count too. |

Flags do the same for one run and win over the settings file:

| Flag | Limit |
|---|---|
| `--max-budget-usd <amount>` | `maxCostUsd` |
| `--max-session-tokens <tokens>` | `maxTokens` |
| `--max-turns <turns>` | `maxTurns` |
| `--max-tool-calls <count>` | `maxToolCalls` |

### What happens at a limit

The check runs before every model request, in the main loop and in every helper agent, including the helpers a workflow starts. A tool call that has started always finishes first.

At 80 percent of a limit ccz shows a one-line notice, once per limit.

In an interactive session, when a limit is reached ccz shows which limit it was and the current totals, then asks what to do: stop, raise the limit for this session (it doubles), or remove the limit for this session. The choice lasts until the session ends. The settings file is not changed.

A helper agent that reaches the shared limit stops and returns an error to its parent that says which limit was reached. The main conversation then asks the user at its next model request.

In print mode (`-p`) the run ends with the result subtype `error_session_limit`, a message that names the limit, and exit code 3. A crash or any other error exits with 1. The two older print mode flags keep their old behaviour: `--max-budget-usd` and `--max-turns` end the run with `error_max_budget_usd` or `error_max_turns` and exit code 1.

### Cost limits and self-hosted models

A model reached through an OpenAI-style, Gemini or Grok connection that is not in the price table costs $0, so a cost limit can never fire for it. When a cost limit is set and the current model has no price, ccz says so once.

Two ways to fix that:

- Give the model a price: `/model-price <input per million> <output per million>`, for example `/model-price 0.5 1.5`. From a shell: `ccz model-price <model> <input per million> <output per million>`. Both write `modelPricing` in the user settings file. Prices are US dollars per million tokens, from 0 to 10000.
- Use `maxTokens`, which needs no prices.

## Defaults that changed

- **Workflows.** A workflow run now has a ceiling of 5,000,000 output tokens when the caller passes no budget. Raise it with the setting `workflowTokenBudget`. The cap of 1,000 helper agents per run is unchanged. Session limits apply to workflow helpers as well.
- **Goal continuation.** A `/goal` now starts at most 10 turns on its own, down from 150, then waits for `/goal continue`. Change it with the setting `goalContinuationMaxRounds` (1 to 150). The notice shows the real limit, for example `(3/10)`.

## /stop-all

`/stop-all` works while a turn is running. It cancels the current turn, then stops every running helper agent, workflow, background shell task and monitor of this session, and removes the scheduled tasks that belong to this session. It prints what it stopped by kind and count.

It does not touch:

- programs that ccz did not start,
- the separate background `work` worker,
- scheduled tasks saved in the project file, which outlive the session,
- cloud sessions. These are counted in the output and can be stopped from `/tasks`.

## Where the code lives

| Part | File |
|---|---|
| Limit decisions, messages, flag mapping | `src/utils/sessionLimits/limits.ts` |
| Counters, warnings, session overrides | `src/utils/sessionLimits/tracker.ts` |
| The gate every model request passes | `src/utils/sessionLimits/enforce.ts`, called at the top of the loop in `src/query.ts` |
| The dialog | `src/utils/sessionLimits/SessionLimitDialog.tsx` |
| Notices and turn cancel from the interactive screen | `src/utils/sessionLimits/interactiveHost.ts`, registered in `src/screens/REPL.tsx` |
| Helper agent error | `packages/builtin-tools/src/tools/AgentTool/runAgent.ts` |
| Print mode result and exit code | `src/QueryEngine.ts`, `src/cli/print.ts` |
| Price check | `isModelPriced` in `src/utils/modelCost.ts` |
| `/model-price` | `src/commands/model-price/` |
| `/stop-all` | `src/commands/stop-all/` |
| Workflow default budget | `packages/workflow-engine/src/engine/budget.ts`, `src/workflow/ports.ts`, `src/workflow/service.ts` |
| Goal round cap | `src/services/goal/goalState.ts`, `src/services/goal/goalRoundLimit.ts` |
| Settings schema | `src/utils/settings/types.ts` |

Tests sit next to each part in `__tests__/`.
