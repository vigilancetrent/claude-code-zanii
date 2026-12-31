# Benchmark

20 small and 30 hard coding tasks that show whether a change to ccz, or a different model, gives better results. Each task runs ccz in a new temporary folder. A hidden check then runs the code the model wrote.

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
| `--level` | `normal` (20 tasks), `hard` (30 tasks) or `all`. Give hard tasks more time, for example `--minutes 20` |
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

If a run stops, start the same command again with `--resume`. Finished runs are kept, also the failed ones, and only the missing ones are done. You can raise `--repeat` in the same way. Resume refuses to go on if the ccz build, settings, model, effort, time limit, notes or tasks have changed, because the results would no longer belong together.

Without `--resume` a run starts from the beginning, and the old result file is kept as `<label>.previous.json`. If runs failed because of wrong settings or a server that was down, correct that and start again without `--resume`.

## Read the report

The report is printed at the end. It can be printed again at any time, also during a run:

```bash
bun evals/report.ts evals/results/my-model.json
```

It shows runs, passes, pass rate, tokens and time for the model, the passes of each task, and the reason for every failure. Each planned run counts:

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

## Where things are

| Path | Content |
|---|---|
| `tasks.ts` | The 20 normal tasks |
| `hardTasks.ts`, `hard/` | The 30 hard tasks: request, starting files and hidden check |
| `references/` | A right answer for each hard task and wrong answers that the check must reject. The model never gets these |
| `run.ts` | The runner, with `processes.ts`, `workspace.ts` and `outcome.ts` |
| `results.ts`, `report.ts` | The result file and the report |

The tasks in `hard/` need only Node 24. The other tasks and the checks for them use Bun.

`bun test evals` proves for all 30 hard tasks, three times in a row, that the check fails on the starting files and passes on the reference answer. It takes about two minutes. When you add a hard task, add its reference answer to `references/index.ts`.

## Compare versions

```bash
bun evals/compare.ts evals/results/old.json evals/results/new.json
```

## Tune the working notes of a model

```bash
bun evals/tune.ts --settings path/to/model.json --teacher sonnet --rounds 3
```

Each round runs the practice tasks, lets a stronger model propose up to 4 small edits to the notes, and keeps them only if the exam tasks get better: more passes, or the same passes in at least 10 percent less time. Nothing changes in ccz by itself. Read the best notes, check them on the hard tasks, and copy them to `~/.zaniicode/model-notes/<model>.md`.

The idea comes from SkillOpt (Microsoft, MIT licence).
