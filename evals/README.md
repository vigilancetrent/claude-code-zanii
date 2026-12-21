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
| `--keep` | Keep the task folders to see what the model did |

Results are written to `evals/results/<label>.json`. Runs spend tokens on the chosen model. A model does not give the same answer every time, so compare at least two runs of each version and ignore a difference of one or two tasks.

Tasks and checks are in `tasks.ts` and `hardTasks.ts`. The runner is `run.ts`.
