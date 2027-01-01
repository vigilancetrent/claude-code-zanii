# Benchmark and session metrics

Two things live here. The benchmark in `evals/` tells you whether a change to ccz or another model gives better results. The session metrics tell you how long turns take and how they end in your normal work.

## Benchmark

### One command

```bash
bun run evals run --label my-change
bun run evals report evals/results/my-change.json
bun run evals compare evals/results/a.json evals/results/b.json
bun run evals plan my-plan.json
bun run evals freeze my-build
bun run evals raw --help
```

All options are in `evals/README.md`.

### What was wrong and is fixed

| Problem | Fix |
|---|---|
| Token counts held about one request and not the whole run | The runner reads `modelUsage` from the last line ccz prints and adds up all models: input, cached and output tokens. It also saves turns and the number of requests. A run that timed out gets the sum of the requests seen in the stream and is marked `tokensKnown: false` |
| Helper agents could not be switched off | `--agents off` passes `--disallowedTools Agent,Workflow,Skill,TeamCreate,SendMessage`. A denied tool is removed from the tool list, so `ExecuteExtraTool` cannot reach it either. `Skill` is blocked because a skill can run as a forked helper agent. The result file also counts how often Agent or Workflow was called |
| Every arm used the owner's own settings, plugins and skills | `--clean-home` gives ccz a new empty config home (`CLAUDE_CONFIG_DIR`) for each run and removes it afterwards. Only the `--settings` file is used |
| A busy machine made runs time out | Each run saves wall time, the time waiting on the model and how busy the processors were at the start. A timeout with less than half of the time spent waiting on the model is reported as `timeout, machine may have been busy` |
| No cost for a pass | The report and the comparison show tokens and minutes for each pass next to the pass rate and its 95% range |
| A rebuild during a run changed the arm | `bun run evals freeze <label>` copies `dist/` to `.eval-builds/<label>/dist` with a hash. The runner refuses a frozen build that was changed |

The defaults are the old behaviour: `--agents on`, no clean home, no frozen build. Old result files are still read, and `--resume` treats them as `agents on` and clean home off.

### Long tasks

`--level long` runs four tasks that need many steps and give a lot of tool output: `long-linked-bugs`, `long-api-migration`, `long-noisy-logs` and `long-spec-feature`. `bun test evals` proves their hidden checks without a model.

### How to run

Build and freeze once, so that all arms use the same ccz:

```bash
bun run build
bun run evals freeze v1
```

A baseline arm:

```bash
bun run evals run --ccz .eval-builds/v1/dist/cli.js --settings path/to/model.json --level hard --repeat 3 --minutes 20 --label baseline
```

A single-agent arm:

```bash
bun run evals run --ccz .eval-builds/v1/dist/cli.js --settings path/to/model.json --level hard --repeat 3 --minutes 20 --agents off --label single-agent
```

Two arms that differ in one switch. Save this as `switch-plan.json`:

```json
{
  "level": "hard",
  "repeat": 3,
  "minutes": 20,
  "arms": [
    { "label": "switch-off", "settings": "path/to/model.json", "build": ".eval-builds/v1/dist/cli.js", "agents": "off" },
    { "label": "switch-on", "settings": "path/to/model.json", "build": ".eval-builds/v1/dist/cli.js", "agents": "off", "env": { "CCZ_SOME_SWITCH": "1" } }
  ]
}
```

```bash
bun run evals plan switch-plan.json
```

If it stops, run the same command again. Finished runs are kept. Add `"cleanHome": true` to both arms to leave your own ccz settings out. The settings file must then hold the model and its key.

## Session metrics

At the end of each turn of an interactive session ccz writes one line to `harness-events.jsonl` in its config home: the model, the wall time of the turn, the time waiting on the model, the number of tool calls and how many failed, and the verdict of the turn record (`checked`, `failed` or `unchecked`) when there is one. It holds counts, names and times only, never a prompt or file content. Set `CCZ_TURN_METRICS=0` to switch this off. Runs with `-p` are not recorded.

`ccz metrics` and the new `/metrics` command print the same report. After the tables it had before, it shows for each model: turns, median and 90th percentile turn time, the share of the time spent waiting on the model, the tool failure rate, and the share of turns with each verdict. The turn table covers all projects, because the event file is shared.

```bash
ccz metrics --days 30
```

```
/metrics 30 all
```

## Where the code is

| Path | Content |
|---|---|
| `evals/cli.ts` | Entry command |
| `evals/run.ts`, `evals/outcome.ts`, `evals/machine.ts` | Runner, reading of the stream, processor load |
| `evals/results.ts`, `evals/report.ts`, `evals/compare.ts` | Result file, report, comparison |
| `evals/plan.ts`, `evals/freeze.ts` | Plan files, frozen builds |
| `evals/long/`, `evals/references/` | Long tasks and their reference answers |
| `src/utils/harnessTurns.ts` | Recording and adding up of turns |
| `src/utils/harnessEvents.ts`, `src/utils/harnessMetrics.ts` | Event file and the report |
| `src/commands/metrics/` | The `/metrics` command |
| `src/screens/REPL.tsx` | Calls `markTurnStart` and `recordTurnMetrics` |
