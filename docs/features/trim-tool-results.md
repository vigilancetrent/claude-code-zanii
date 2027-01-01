# Trim tool results on overflow

This feature is an experiment. It is off by default and must be measured before it becomes a default.

## What it changes

When a provider rejects a request because it no longer fits the context window, ccz normally compacts the conversation. Compaction asks the model for a summary. That costs a full request and loses detail.

With this feature on, ccz first tries a cheaper step that calls no model:

1. It looks at the tool results in the request that was rejected.
2. Every text tool result longer than 8,000 characters is cut to its first 2,000 characters, one marker line, and its last 2,000 characters. The marker line says how many characters were removed and that the full result is in the session transcript. Where a line break is within 200 characters of the cut, the cut is made on the line break.
3. The request is sent again, once.

If nothing could be trimmed, or the trimmed request is rejected again, ccz compacts the conversation exactly as before. There is at most one trim and retry for each overflow.

These are never trimmed:

- The tool results that follow the last assistant turn. The model has not answered them yet.
- Image blocks.
- Results that are already a persisted output note with a file path.
- Anything that is not a tool result.

Only the copy that is sent to the model is changed. The stored transcript keeps the full results. The shorter copy is used until the current turn ends. The next user turn starts from the full conversation again.

Each trim writes a `tool_results_trimmed` line to `harness-events.jsonl` in the ccz config folder, with the number of results trimmed and the characters removed.

## Switch it on

Use either one:

- Environment variable: `CCZ_TRIM_TOOL_RESULTS=1`
- Setting in `settings.json`: `"trimToolResultsOnOverflow": true`

## Measure it

Use the benchmark in `evals/` (see `evals/README.md`). Run the same tasks with and without the switch and compare the two reports. The benchmark starts ccz as a child process, so the environment variable is passed on.

```bash
bun run build
bun evals/run.ts --level hard --repeat 3 --minutes 20 --label trim-off
CCZ_TRIM_TOOL_RESULTS=1 bun evals/run.ts --level hard --repeat 3 --minutes 20 --label trim-on
bun evals/report.ts evals/results/trim-off.json
bun evals/report.ts evals/results/trim-on.json
```

Compare pass rate and tokens. Count the `tool_results_trimmed` lines in `harness-events.jsonl` for the time of the second run. If the count is zero, no request overflowed and the two runs say nothing about this feature. Use a model with a small context window, or longer tasks, so that overflow happens.

Make it a default only if the pass rate does not drop and tokens or time go down.

## Where the code lives

| File | Job |
|---|---|
| `src/services/compact/trimToolResults.ts` | The pure trimming function and the decision between trim and compaction |
| `src/services/compact/__tests__/trimToolResults.test.ts` | Tests |
| `src/query.ts` | The overflow branch calls the decision before reactive compaction |
| `src/utils/settings/types.ts` | The `trimToolResultsOnOverflow` setting |
| `src/utils/harnessEvents.ts` | The `tool_results_trimmed` event name |
