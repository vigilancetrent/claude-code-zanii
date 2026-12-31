# Zanii Conductor link

Zanii Conductor can launch ccz as the engine for one of its jobs. This page explains what ccz does when Conductor starts it. Normal ccz users are not affected: every part of this feature is off unless the variables below are set.

## The switch

| Variable | Meaning |
|---|---|
| `CCZ_CONDUCTOR=1` | Turns the link on. |
| `CCZ_CONDUCTOR_JOB` | Absolute path to the `job.json` file written by Conductor. |
| `CCZ_CONDUCTOR_HOME` | Path to a Conductor checkout. Only needed for the `conductor-job` skill. |

When `CCZ_CONDUCTOR` is not set, ccz builds the same system prompt and tool list as before, adds no request headers, registers no handlers and writes no files.

## What happens at startup

ccz reads `job.json` once and keeps it in memory, so later edits to the file have no effect. If the file is missing, unreadable, not JSON, has a `version` other than 1, or lacks `job_id` or `events_path`, ccz prints one line on stderr and exits with code 78.

## Agent identity

The `agent` section changes the session:

- `system_prompt` replaces the opening identity line of the system prompt. The rest of the prompt stays.
- `lessons` are added as a section headed "Lessons from earlier jobs", one bullet each.
- `tools` limits the tool pool, MCP tools included, to the names listed.
- `model` and `effort` become the session model and effort. A `--model` flag on the command line still wins.
- Every model request carries `x-conductor-agent-id`, `x-conductor-agent-version` and `x-conductor-job-id`, on all providers and for sub-agents too.

## Grants

The `grant` token is checked once at startup. It must be a v3 token signed with ML-DSA-87 (post-quantum, FIPS 204) by the key in `grant.public_key`, name this job (`sub` is `job:<job_id>`), match the attempt when `att` is present, and not be expired. Any problem means ccz treats the job as having no grants at all.

Before each tool call ccz works out what the call does: push, force push, destroy, network access, reading or writing secret files, MCP calls and sending messages. For each kind listed in `grant.gated` it needs a matching grant. In `enforce` mode a missing grant refuses the call with `Conductor grant missing for <kind>:<target>`. In `log` mode the call runs and the miss is recorded. This check runs in `-p` mode with `--dangerously-skip-permissions`, and for sub-agents.

## Live Sentinel

Sentinel patterns from the `sentinel` section run while the job runs. Edit patterns see the new text of Write, Edit, MultiEdit and NotebookEdit calls, command patterns see Bash and PowerShell commands, and read patterns see the results of Read, WebFetch and MCP tools. In `hold` mode a critical edit or command is blocked and a matching read result gets a warning telling the model to treat it as data. `watch` mode only records. A pattern that does not compile is reported once and skipped.

## Events file

ccz appends one JSON object per line to `events_path`: `start`, `turn`, `tool`, `grant`, `sentinel` and one `final` line with the status (`done`, `needs_you`, `failed` or `stopped`), token counts, tool counts, blocked count and a short summary. Tool errors and the summary pass through secret redaction first. A pattern that fails to compile is reported as a `sentinel_pattern_error` line.

## Sending work to Conductor

When `CCZ_CONDUCTOR_HOME` is set, the `conductor-job` skill tells the model how to submit a job with `python -m conductor_app submit --json <file>` and read its verdict with `python -m conductor_app verdict <job_id> --json`. ccz says a job passed only when the outcome is `verified_done`.

## Where the code lives

All of it is in `src/conductor/`: `jobFile.ts` (loader), `grantToken.ts` (ML-DSA-87 check), `actions.ts` (tool call to action mapping and globs), `sentinel.ts`, `events.ts`, `identity.ts` and `session.ts`, which ties them together. The skill is `src/skills/bundled/conductorJob.ts`. Tests are in `src/conductor/__tests__/` and `tests/integration/conductor-switch-off.test.ts`.
