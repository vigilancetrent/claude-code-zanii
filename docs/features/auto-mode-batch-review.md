# Auto mode batch review

This feature is an experiment. It is off by default and must be measured before it becomes a default.

## What it changes

In auto mode, ccz asks a classifier model whether each risky tool call may run. Every check is one extra request. A response with five risky calls costs five checks. On a slow self-hosted model that is most of the waiting time.

With this feature on, ccz reviews the risky calls of one model response in a single classifier request:

1. When the response is complete, ccz works out which of its tool calls would reach the classifier. Calls that a rule allows or denies, calls on the safe tool list, edits that accept-edits mode would allow, and calls that must be approved by the user are left out. They keep the normal path.
2. If fewer than two calls are left, or more than 20, nothing new happens.
3. ccz sends one request with the same system prompt, rules and conversation context as the normal check. The calls are listed with an index each. The classifier must return one verdict for every index.
4. When each call reaches its normal permission check, its stored verdict is used in place of a new request. An allow lets the call run. A block refuses it with the same message and the same denial counting as a normal block.

## What it saves

A response with N calls that need review costs one classifier request instead of N. Nothing is saved for responses with zero or one such call.

## The stricter rule

When the classifier blocks any call in the batch, the other reviewed calls of that response are refused too. The model is told that another call in the same response was refused. This stops the model from running half of a plan. Calls on the safe tool list, and calls allowed by a rule, still run.

The calls refused for this reason do not add to the classifier denial counters. Only the call the classifier blocked is counted.

The rule lives in one function, `blockEveryReviewedCallWhenOneIsRefused`, so it can be removed alone if measurement shows it hurts.

## What it never does

Batching can only save requests or refuse more. It cannot allow a call that is blocked today.

- If the batch request fails, or the reply is missing, cannot be parsed, has an unknown field, a repeated index or the wrong number of verdicts, the whole batch is thrown away. Every call then gets the normal single check.
- A verdict belongs to one exact tool name and input. If the call that arrives is different, for example because a hook changed the input, the verdict is ignored and the normal single check runs.
- A verdict is used once. Verdicts are dropped when the tools of the response have finished and when the next response starts. A subagent cannot see the verdicts of another agent.
- All checks that run before the classifier today still run for every call, in the same order.

## Side effects to know about

- Tool calls start after the response is complete. Without the switch, ccz can start a tool call while the rest of the response is still streaming. This only applies while the switch is on and auto mode is active.
- The batch request is not used with the two stage classifier. With that classifier every call keeps its own check.
- The classifier judges several calls in one reply. A small model may judge less well this way. Compare denial counts before trusting it.

## Switch it on

Use either one:

- Environment variable: `CCZ_AUTO_BATCH_REVIEW=1`
- Setting in `settings.json`: `"autoModeBatchReview": true`

## Measure it

Run the same tasks with and without the switch (see `evals/README.md`) and compare:

- Requests per task. Each batch writes an `auto_batch_review` line to `harness-events.jsonl` in the ccz config folder. `reviewed` is the number of calls in the batch and `saved_requests` is the number of classifier requests it replaced. A discarded batch is written with `saved_requests=-1` and the reason, because it cost one request and saved none.
- Denial counts. Count the tool results that start with the auto mode refusal message in both runs. More denials with the switch on come from the stricter rule or from weaker batch judgement. Fewer denials mean the batch allowed something a single check refused, which must be looked at before the feature is trusted.
- Task success and wall time.

## Where the code lives

- `src/utils/permissions/autoModeBatchReview.ts`: verdict parsing, the verdict store, the stricter rule.
- `src/services/tools/autoModeBatchPrepass.ts`: the switch, choosing the calls, the harness event.
- `src/utils/permissions/yoloClassifier.ts`: `requestYoloBatchVerdicts`, the batch request.
- `src/utils/permissions/permissions.ts`: `needsAutoModeClassifierReview`, and the point where a stored verdict replaces the classifier request.
- `src/services/tools/toolOrchestration.ts`: runs the review before the tool calls of a response.
- Tests: `src/utils/permissions/__tests__/autoModeBatchReview.test.ts`.
