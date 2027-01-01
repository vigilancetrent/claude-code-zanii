# Benchmark

20 small, 30 hard and 4 long coding tasks that show whether a change to ccz, or a different model, gives better results. Each task runs ccz in a new temporary folder. A hidden check then runs the code the model wrote.

One command starts everything:

```bash
bun run evals run --label my-change
bun run evals report evals/results/my-change.json
bun run evals compare evals/results/old.json evals/results/new.json
bun run evals plan my-plan.json
bun run evals freeze my-build
bun run evals raw --help
```

`bun run evals run` takes the same options as `bun evals/run.ts`, and the files below still work on their own.

```bash
bun run build
bun evals/run.ts --label my-change
bun evals/run.ts --settings path/to/settings.json --label other-model
bun evals/run.ts --only csv-parser,lru-cache --parallel 2
```

To judge a model, run the 30 hard tasks three times:

```bash
bun evals/run.ts --level hard --repeat 3 --minutes 20 --settings path/to/model.json --label my-model
```

That is 90 runs. At 5 minutes a task it takes about 7.5 hours of server time one at a time. With the limit of 20 minutes it can never take more than about 30 hours.

| Option | Meaning |
|---|---|
| `--ccz` | The `cli.js` to test, default `dist/cli.js` |
| `--settings`, `--model`, `--effort` | Passed on to ccz |
| `--level` | `normal` (20 tasks), `hard` (30 tasks), `long` (4 tasks) or `all` (normal and hard). Give hard and long tasks more time, for example `--minutes 20` |
| `--agents` | `on` (default) or `off`. With `off` ccz gets `--disallowedTools Agent,Workflow,Skill,TeamCreate,SendMessage`, so it cannot start a helper agent |
| `--clean-home` | Run ccz with a new, empty config home for each run, so your own plugins, skills, memory and instructions do not count. Only the file given with `--settings` is used, so it must hold the model and its key |
| `--env` | `NAME=VALUE`, a switch for ccz as an environment variable. Can be given several times. The value is written to the result file, so never put a key here |
| `--only` | Task names, separated by commas |
| `--parallel` | Tasks at once, default 1. Keep 1 for a server that handles one request at a time |
| `--minutes` | Time limit for each task, default 6 |
| `--repeat` | Run each task several times. Use at least 3 before you trust a small difference |
| `--split` | `practice` or `exam`: half of the tasks each. Tune on one half and judge on the other |
| `--notes` | A file with working notes to try instead of the built-in ones |
| `--resume` | Go on with the run of this label, see below |
| `--keep` | Keep the task folders to see what the model did |

Results are written to `evals/results/<label>.json` after every single run. What the model did in each task is written to `evals/results/<label>-traces/`. Runs spend tokens on the chosen model.

## Resume

If a run stops, start the same command again with `--resume`. Finished runs are kept, also the failed ones, and only the missing ones are done. You can raise `--repeat` in the same way. Resume refuses to go on if the ccz build, settings, model, effort, time limit, notes, tasks, `--agents`, `--clean-home` or `--env` have changed, because the results would no longer belong together.

Without `--resume` a run starts from the beginning, and the old result file is kept as `<label>.previous.json`. If runs failed because of wrong settings or a server that was down, correct that and start again without `--resume`.

## Read the report

The report is printed at the end. It can be printed again at any time, also during a run:

```bash
bun evals/report.ts evals/results/my-model.json
```

It shows runs, passes, pass rate, tokens and time for the model, the tokens and minutes spent for each pass (all runs count, also the failed ones), the passes of each task, and the reason for every failure. Each planned run counts:

| Result | Meaning |
|---|---|
| `passed` | ccz ended normally with an answer, and the hidden check passed |
| `wrong answer` | The hidden check failed |
| `timeout` | The time limit was reached |
| `crash` | ccz ended with an error code or without a report |
| `model error` | ccz reported an error, for example from the server |
| `empty answer` | The final answer has no text |
| `not started` | ccz or the model never began, for example because of wrong settings or a server that is down |
| `runner error` | The benchmark itself failed, for example because the disk is full |

Everything but `passed` is a failure, even if the files happen to pass the check. The result file then has `checkPassed: true`.

The 95% range (Wilson) says how far the true pass rate may be from the measured one. 45 passes in 90 runs are 50.0%, with a range of 39.9% to 60.1%. If the ranges of two models do not overlap, the difference is most likely real. If they overlap, the runs do not prove a difference: look at the tasks one by one with `compare.ts`, or repeat more often. The range is a little too narrow, because three runs of the same task are more alike than runs of different tasks.

## What a result file holds for each run

| Field | Meaning |
|---|---|
| `inputTokens`, `cachedTokens`, `outputTokens` | Totals of all requests and all models of the run, from `modelUsage` in the last line ccz prints. `inputTokens` includes the cached ones. A run that ended without that line (a timeout or a crash) has the sum of the requests seen in the stream, and `tokensKnown: false` |
| `turns`, `requests` | Turns as ccz counts them, and model replies seen in the stream |
| `seconds` | Wall time |
| `apiSeconds` | Time ccz waited on the model, as ccz reports it. Missing when the run did not end normally |
| `modelWaitSeconds` | The same, measured by the runner from the times the stream lines arrived. Also there after a timeout |
| `cpuBusyAtStart` | Share of the processors that was busy just before the run, 0 to 1 |
| `agentCalls` | How often the model called Agent or Workflow |

The run settings (`runSettings`) hold the build, its hash, the settings file, `agents`, `cleanHome`, `env` and the hash of a frozen build.

A timeout where ccz waited on the model for less than half of the time is reported as `timeout, machine may have been busy`. The model was not the slow part, so run it again on a quiet machine before you count it.

## Freeze a build

```bash
bun run build
bun run evals freeze before-change
bun evals/run.ts --ccz .eval-builds/before-change/dist/cli.js --label before
```

`freeze` copies `dist/` to `.eval-builds/<label>/dist` and writes the hash of all its files to `.eval-builds/<label>/build.json`. A later `bun run build` cannot change that arm. The runner checks the hash at the start and refuses a frozen build that was changed.

## Run several arms from a plan file

```json
{
  "level": "hard",
  "repeat": 3,
  "minutes": 20,
  "arms": [
    { "label": "baseline", "settings": "model.json", "build": ".eval-builds/v1/dist/cli.js" },
    { "label": "single-agent", "settings": "model.json", "build": ".eval-builds/v1/dist/cli.js", "agents": "off" },
    { "label": "with-switch", "settings": "model.json", "build": ".eval-builds/v1/dist/cli.js", "env": { "CCZ_SOME_SWITCH": "1" }, "cleanHome": true }
  ]
}
```

```bash
bun run evals plan my-plan.json
```

The arms run one after another, each with `--resume`, so a stopped plan goes on where it was when you start it again. At the end it prints one line for each arm (pass rate, 95% range, tokens and minutes for each pass) and the tasks side by side. The top level takes `level`, `only`, `split`, `repeat`, `minutes`, `parallel`, `model`, `effort`, `notes` and `out`. An arm takes `label`, `settings`, `build`, `agents`, `cleanHome` and `env`.

## Where things are

| Path | Content |
|---|---|
| `tasks.ts` | The 20 normal tasks |
| `hardTasks.ts`, `hard/` | The 30 hard tasks: request, starting files and hidden check |
| `long/` | The 4 long tasks: many steps and a lot of tool output, to test how ccz handles a full context |
| `references/` | A right answer for each hard and long task and wrong answers that the check must reject. The model never gets these |
| `cli.ts` | The entry command `bun run evals` |
| `run.ts` | The runner, with `processes.ts`, `workspace.ts`, `outcome.ts` and `machine.ts` |
| `results.ts`, `report.ts` | The result file and the report |
| `plan.ts`, `freeze.ts` | Plan files and frozen builds |

The tasks in `hard/` need only Node 24. The other tasks and the checks for them use Bun.

The long tasks are `long-linked-bugs` (three causes in ten files, 80 tests with long output), `long-api-migration` (a new interface and 26 callers), `long-noisy-logs` (the causes are in a log of over 4000 lines) and `long-spec-feature` (a feature from a long handbook with later decisions at its end). Run them with `--level long --minutes 30`.

`bun test evals` proves for all 30 hard and 4 long tasks, three times in a row, that the check fails on the starting files and passes on the reference answer, and that it rejects the wrong answers. It takes about two minutes and needs no model. When you add a hard or long task, add its reference answer to `references/index.ts`.

## Compare versions

```bash
bun evals/compare.ts evals/results/old.json evals/results/new.json
```

It prints one line for each arm, then the tasks side by side.

## Tune the working notes of a model

```bash
bun evals/tune.ts --settings path/to/model.json --teacher sonnet --rounds 3
```

Each round runs the practice tasks, lets a stronger model propose up to 4 small edits to the notes, and keeps them only if the exam tasks get better: more passes, or the same passes in at least 10 percent less time. Nothing changes in ccz by itself. Read the best notes, check them on the hard tasks, and copy them to `~/.zaniicode/model-notes/<model>.md`.

The idea comes from SkillOpt (Microsoft, MIT licence).
