# Completion checks

Three checks that stop a model from ending a task too early. All three are off by default. Each one costs one extra request when it fires, so switch one on as a default only after the benchmark shows a gain.

Lean mode is the one exception: it keeps the final check on, as before.

## The three checks

| Check | Setting | Environment variable | Harness event |
|---|---|---|---|
| Evidence check | `completionChecks.evidence` | `CCZ_MAIN_EVIDENCE_CHECK=1` | `evidence_check` |
| Announced-intent nudge | `completionChecks.intentNudge` | `CCZ_INTENT_NUDGE=1` | `intent_nudge` |
| Final check | `completionChecks.finalCheck` | `CCZ_FINAL_CHECK=1` | `final_check` |

```json
{
  "completionChecks": {
    "evidence": true,
    "intentNudge": true,
    "finalCheck": true
  }
}
```

### Evidence check

Main agent only. When a turn would end, ccz looks at the tool calls made since the last user message, with the same logic as the turn record (`docs/features/turn-record.md`).

- Files were changed and the last check command (test, build, lint, type check) failed: the reminder names the command and says to fix the cause or report plainly what still fails.
- Files were changed after the last check command passed: the reminder says the last edits were not checked and to run the check again.
- No check command ran in the turn: no reminder. Some tasks have nothing to run.
- The exit status of the check was hidden (a pipe, `|| true`, a background run): no reminder.

Helper agents keep their own older check (files edited and the last command failed). It is not changed.

With this switch on, the main agent no longer gets that older check. A failed last command that is not a check command, with no check command in the turn, now gives no reminder.

### Announced-intent nudge

When a reply has text, no tool call, and its last sentence announces an action ("I will now", "I'll now", "I am going to", "I'm going to", "Let me", "Now I will", "Next, I will", followed by a verb), ccz says once that no tool call was made: make the call now, or give the final answer without announcing more work.

It does not fire when the reply ends with a question mark, when the announcement is not the last sentence (for example "I will now summarise what changed:" followed by the summary), or when the verb needs no tool (know, summarise, recap, explain, wait, stop, leave, be).

### Final check

After 12 or more tool rounds, ccz repeats the request once and asks the model to compare the result with it, point by point. Single pass. The setting does the same as the environment variable.

## Rules for all three

- At most one reminder of each kind in one user turn.
- Only one reminder at one turn end. Order: evidence, then intent nudge, then final check. An empty reply and open task list items are handled first, as before.
- No reminder after the user cancelled.
- With all switches off, the turn end is the same as before.

## How to measure

Use the benchmark in `evals/` (see `evals/README.md`). Run the same tasks twice with the same model, once without the switch and once with it, then compare the pass rate.

```bash
bun run build
bun evals/run.ts --level hard --repeat 3 --minutes 20 --settings base.json --label base
bun evals/run.ts --level hard --repeat 3 --minutes 20 --settings with-evidence.json --label with-evidence
bun evals/report.ts evals/results/base.json
bun evals/report.ts evals/results/with-evidence.json
```

`with-evidence.json` is a copy of `base.json` with `"completionChecks": {"evidence": true}` added. Do the same for `intentNudge` and `finalCheck`, one switch per run, so each gain is measured alone. Use `--repeat 3` or more before trusting a small difference, and compare tokens and time as well as passes. The file `harness-events.jsonl` in the ccz config folder shows how often each reminder fired.

## Where the code lives

- `src/query/completionChecks.ts`: the switches, the wording, the announcement patterns and the order.
- `src/query/turnGuards.ts`: the once-per-turn state (`evidenceReminder`, `intentNudgeReminder`, `finalCheckReminder`).
- `src/query.ts`: the single call where a turn would end.
- `src/utils/turnRecord.ts`: how a check command is recognised and judged.
- `src/utils/settings/types.ts`: the `completionChecks` setting.
- Tests: `src/query/__tests__/completionChecks.test.ts`, `src/query/__tests__/queryTurnGuards.test.ts`.
