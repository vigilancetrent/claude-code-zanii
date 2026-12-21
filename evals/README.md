# Benchmark

20 small coding tasks that show whether a change to ccz, or a different model, gives better results. Each task runs ccz in a new temporary folder. A hidden check then runs the code the model wrote.

```bash
bun run build
bun evals/run.ts --label my-change
bun evals/run.ts --settings path/to/settings.json --label other-model
bun evals/run.ts --only csv-parser,lru-cache --parallel 2
```

| Option | Meaning |
|---|---|
| `--ccz` | The `cli.js` to test, default `dist/cli.js` |
| `--settings`, `--model`, `--effort` | Passed on to ccz |
| `--level` | `normal` (20 tasks), `hard` (6 tasks) or `all`. Give hard tasks more time, for example `--minutes 15` |
| `--only` | Task names, separated by commas |
| `--parallel` | Tasks at once, default 1. Keep 1 for a server that handles one request at a time |
| `--minutes` | Time limit for each task, default 6 |
| `--repeat` | Run each task several times. Use at least 3 before you trust a small difference |
| `--split` | `practice` or `exam`: half of the tasks each. Tune on one half and judge on the other |
| `--notes` | A file with working notes to try instead of the built-in ones |
| `--keep` | Keep the task folders to see what the model did |

Results are written to `evals/results/<label>.json`. Runs spend tokens on the chosen model. A model does not give the same answer every time, so compare at least two runs of each version and ignore a difference of one or two tasks.

Tasks and checks are in `tasks.ts` and `hardTasks.ts`. The runner is `run.ts`.

What the model did in each task is written to `evals/results/<label>-traces/`.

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
