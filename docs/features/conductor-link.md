# Zanii Conductor link

Zanii Conductor can launch ccz as the engine for one of its jobs. This page explains what ccz does when Conductor starts it. Normal ccz users are not affected: every part of this feature is off unless the variables below are set.

## The switch

| Variable | Meaning |
|---|---|
| `CCZ_CONDUCTOR=1` | Turns the link on. |
| `CCZ_CONDUCTOR_JOB` | Absolute path to the `job.json` file written by Conductor. |
| `CCZ_CONDUCTOR_HOME` | Path to a Conductor checkout. Only needed for the `conductor-job` skill. |

When `CCZ_CONDUCTOR` is not set, ccz builds the same system prompt and tool list as before, prints the same output, adds no request headers, registers no handlers and writes no files.

## What happens at startup

Start ccz with `-p --output-format stream-json --verbose`. Any other output format stops it with exit code 78.

ccz reads `job.json` once and keeps it in memory, so later edits to the file have no effect. The file must have `version` 2, `job_id`, `attempt` and `events_path`. All other parts are optional. A missing or unreadable file, another version, or a field with the wrong type stops ccz with one line on stderr and exit code 78.

## Agent identity

The `agent` section changes the session:

- `system_prompt` replaces the opening identity line of the system prompt. The rest of the prompt stays.
- `lessons` are added as a section headed "Lessons from earlier jobs", one bullet each.
- `tools` limits the tool pool, MCP tools included, to the names listed.
- `model` and `effort` become the session model and effort. A `--model` flag on the command line still wins.
- Every model request carries `x-conductor-agent-id`, `x-conductor-agent-version` and `x-conductor-job-id`, on all providers, for sub-agents and for small background requests too.

## Grants

The `grant` token is checked once at startup. It must be a v3 token signed with ML-DSA-87 (post-quantum, FIPS 204) by the key in `grant.public_key`, name this job (`sub` is `job:<job_id>`), match the attempt when `att` is present, and not be expired. Any problem means ccz treats the job as having no grants at all.

Before each tool call ccz works out what the call does: push, force push, destroy, network access, reading or writing secret files, MCP calls and sending messages. For each kind listed in `grant.gated` it needs a matching grant. In `enforce` mode a missing grant refuses the call with `Conductor grant missing for <kind>:<target>`. In `log` mode the call runs and the miss is recorded. This check runs in `-p` mode with `--dangerously-skip-permissions`, and for sub-agents.

## Live Sentinel

Sentinel patterns from the `sentinel` section run while the job runs. Edit patterns see the new text of Write, Edit, MultiEdit and NotebookEdit calls, command patterns see Bash and PowerShell commands, and read patterns see the results of Read, WebFetch and MCP tools. In `hold` mode a critical edit or command is blocked and a matching read result gets a warning telling the model to treat it as data. `watch` mode only records. A pattern that does not compile is reported once and skipped.

## Events

ccz prints each event as one line on standard output, between the normal stream-json lines:

```json
{"type":"conductor","event":{"v":2,"seq":1,"type":"start","at":1.5,"job_id":"q-123","attempt":1}}
```

`seq` starts at 1 and rises by 1, so a missing line can be noticed. `events_path` gets a copy of the inner object for people to read. Decide from standard output only, because the agent's own commands can write to the copy. Tool errors and the summary pass through secret redaction first.

The fields of every event are in `schema/conductor-events-v2.json` (JSON Schema). After a change to the event code, run `bun run generate:conductor-schema`. The command refuses to change the fields of a version that is already published.

## Requests, tokens and cost

Every model request gives a `request` event: the main agent, helpers, compaction and other summaries, safety checks and small background requests. A retry is a separate event. Each one names the model asked for and the model the server says answered.

- A token count the server did not send is `null`, never 0.
- The cost comes from `pricing` in the job file, then the `modelPricing` setting, then the built-in price of known Anthropic models. Otherwise it is `null` with `cost_status` `unknown`. Amounts are whole micros of a dollar.
- The normal cost display of ccz does not change.

## Token limit

`limits.max_total_tokens` covers input, output and cache tokens of the whole job, helpers included. Close to the limit ccz lowers the output length of a request to what is left. When fewer than 1,000 output tokens would be left, the request is not sent, running helpers are stopped and the job ends with `out_of_budget`. Input is an estimate until the server answers, so one request can pass the limit slightly. `limit_overrun_tokens` reports by how much.

A helper reserves its full output length while it waits for an answer. With many parallel helpers, set the limit well above the number of helpers times the output length of the model, or the job can stop while tokens are still unused.

## How a job ends

The last event is `final`, with a `status` and a `stop_code`:

| `stop_code` | `status` | Meaning |
|---|---|---|
| `finished` | `done` | Ended normally |
| `needs_person` | `needs_you` | The last text has a line starting with `NEEDS YOU` |
| `stuck` | `failed` | Repeated tool call, turn limit or no progress |
| `out_of_budget` | `failed` | Token or dollar limit |
| `refused` | `failed` | The model declined |
| `model_down` | `failed` | No usable answer from the model server after the retries |
| `context_full` | `failed` | The prompt is too long and compaction did not help |
| `interrupted` | `stopped` | A signal or an abort |
| `internal_error` | `failed` | Anything else |

The exit code is 0 for `done` and `needs_you`, 1 for the rest and 78 for a bad start.

In a job ccz never changes the model or provider by itself. `--fallback-model`, the `providerFallback` and `planModel` settings and the server-side refusal fallback have no effect. When a connection is refused or dropped, ccz keeps trying for up to 30 minutes, as in every `-p` run, before it reports `model_down`.

## Sending work to Conductor

When `CCZ_CONDUCTOR_HOME` is set, the `conductor-job` skill tells the model how to submit a job with `python -m conductor_app submit --json <file>` and read its verdict with `python -m conductor_app verdict <job_id> --json`. ccz says a job passed only when the outcome is `verified_done`.

## Where the code lives

The code is in `src/conductor/` and the skill is `src/skills/bundled/conductorJob.ts`. Unit tests are in `src/conductor/__tests__/` and `tests/integration/conductor-switch-off.test.ts`. `bun run test:conductor` builds ccz and runs whole jobs against the fake model server of `packages/conductor-test-kit`.
