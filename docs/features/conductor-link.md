# Zanii Conductor link

Zanii Conductor can launch ccz as the engine for one of its jobs. This page explains what ccz does when Conductor starts it. Normal ccz users are not affected: every part of this feature is off unless the variables below are set.

## The switch

| Variable or option | Meaning |
|---|---|
| `CCZ_CONDUCTOR=1` | Turns the link on. |
| `CCZ_CONDUCTOR_JOB` | Absolute path to the `job.json` file written by Conductor. |
| `--managed` | Option for a job inside a locked box. See "Managed mode". |
| `CCZ_CONDUCTOR_HOME` | Path to a Conductor checkout. Only needed for the `conductor-job` skill. |

When `CCZ_CONDUCTOR` is not set, ccz builds the same system prompt and tool list as before, prints the same output, adds no request headers, registers no handlers and writes no files.

## What happens at startup

Start ccz with `-p --output-format stream-json --verbose`. Any other output format stops it with exit code 78.

ccz reads `job.json` once and keeps it in memory, so later edits to the file have no effect. The file must have `version` 2, `job_id`, `attempt` and `events_path`. All other parts are optional. A missing or unreadable file, another version, or a field with the wrong type stops ccz with one line on stderr and exit code 78.

## Managed mode

`ccz --managed -p --output-format stream-json --verbose "..."` runs a job without anything personal and without background traffic. It needs the switch and a job file with an absolute `state_dir`. Otherwise ccz prints one line on stderr and exits with code 78.

- Settings, cache, logs, transcripts and temporary files go to `state_dir`. ccz writes only there and in the job folder, apart from `events_path` and the other paths you name in the job file.
- Personal memory, settings, hooks, skills, plugins and MCP servers are not read. Neither are `CLAUDE.local.md`, `.claude/settings.local.json` and `CLAUDE.md` files above the project.
- Updates, downloads, telemetry, release notes, remote settings, receipts and plugin sync are off.
- Only the servers in `mcp_servers` of the job file start. `.mcp.json` and servers named in an agent file do not.
- The project's own `CLAUDE.md`, skills, agents and `.claude/settings.json` still work. Project settings cannot change the model address, keys, proxy, plugins or the folders above, and hooks that call a web address are skipped.
- The system prompt, tools, effort, context and output length stay as in normal ccz. Only the part about personal memory is missing.

Give the address and key of the model server in the environment, for example `CLAUDE_CODE_USE_OPENAI`, `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_MODEL`. Commands, hooks and MCP servers do not inherit the model keys. A command that runs as the same user may still find them in other ways, so the box has to keep commands away from the ccz process.

`--bare`, `--chrome`, `--mcp-config`, `--plugin-dir` and `--setting-sources` cannot be combined with `--managed`.

In a job without `--managed`, the servers in `mcp_servers` are added to the ones ccz finds itself.

## Receipts

In a Conductor job, with or without `--managed`, ccz creates no machine identity and no ledger account and sends no receipts. Conductor signs the tool history itself. Normal users keep their receipts.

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

WebFetch and the other web tools count as network access to the host in the address. WebSearch has no single host, so it needs a `net` grant for `*`. A tool that is started through ExecuteExtraTool is checked like the tool itself.

### Secret files

A file is secret when its name starts with `.env`, or when it lies in a folder named `secrets` or `sectrets`. Templates such as `.env.example` and `.env.sample` are not secret. The check covers Read, Write, Edit and Grep, and shell commands such as `cat`, `Get-Content`, `cp`, `source` and redirection. Commands that only use the name, such as `ls`, `test -f` and `git add`, are not stopped, and neither are commit messages that mention a secret folder.

This is a check of the command text and it can be avoided, for example with a script that builds the file name. It catches mistakes and simple attempts. The real barrier is the locked box: do not put secrets where the job can read them.

## Questions to Conductor

With a `permission` section, a call without a grant is not refused at once. ccz writes `<question_id>.question.json` to `permission.dir` and waits up to `wait_seconds` for `<question_id>.answer.json`. All missing actions of the call are in one question.

- The answer must be signed with ML-DSA-87 by the key in `permission.public_key`, and must match the question in every field. It works once, for that call.
- A wrong, unreadable or oversized answer is ignored and ccz keeps waiting. Without a valid answer in time the call is refused.
- Helpers that are not waiting keep working. An interrupt ends the wait at once.
- Sentinel is checked first, so nobody is asked about a command that is blocked anyway.

Each question gives one `question` event with the first action, and one `grant` event with `source` `question` for every action. ccz leaves the question files in the folder.

## Live Sentinel

Sentinel patterns from the `sentinel` section run while the job runs. Edit patterns see the new text of Write, Edit, MultiEdit and NotebookEdit calls, command patterns see Bash and PowerShell commands, and read patterns see the results of Read, WebFetch and MCP tools. In `hold` mode a critical edit or command is blocked and a matching read result gets a warning telling the model to treat it as data. `watch` mode only records. A pattern that does not compile is reported once and skipped.

## Events

ccz prints each event as one line on standard output, between the normal stream-json lines:

```json
{"type":"conductor","event":{"v":2,"seq":1,"type":"start","at":1.5,"job_id":"q-123","attempt":1}}
```

`seq` starts at 1 and rises by 1, so a missing line can be noticed. `events_path` gets a copy of the inner object for people to read. Decide from standard output only, because the agent's own commands can write to the copy. Tool errors, claims and the summary pass through secret redaction first.

The fields of every event are in `schema/conductor-events-v2.json` (JSON Schema). After a change to the event code, run `bun run generate:conductor-schema`. The command refuses to change the fields of a version that is already published.

## Requests, tokens and cost

Every model request gives a `request` event: the main agent, helpers, compaction and other summaries, safety checks and small background requests. A retry is a separate event. Each one names the model asked for and the model the server says answered.

- A token count the server did not send is `null`, never 0.
- The cost comes from `pricing` in the job file, then the `modelPricing` setting, then the built-in price of known Anthropic models. Otherwise it is `null` with `cost_status` `unknown`. Amounts are whole micros of a dollar.
- The normal cost display of ccz does not change.

## Token limit

`limits.max_total_tokens` covers input, output and cache tokens of the whole job, helpers included. Close to the limit ccz lowers the output length of a request to what is left. When fewer than 1,000 output tokens would be left and no other request is open, the request is not sent, running helpers are stopped and the job ends with `out_of_budget`. Input is an estimate until the server answers, so one request can pass the limit slightly. `limit_overrun_tokens` reports by how much.

A request reserves its full output length while it waits for an answer. When the next request does not fit beside the open ones, it waits for them to finish, first come first served. The job ends with `out_of_budget` only when a request does not fit and nothing else is open. With many parallel helpers, a limit close to their combined output length makes them run one after another.

## Claims

Before `final`, ccz compares the final answer of the main agent with the tool calls that were recorded, its own and those of its helpers, and writes one `claims` event. It looks for four kinds of claim: a check passed or was run (tests, build, lint, type check), a file was created or changed, a command was run, and something was pushed or deployed.

| `verdict` | Meaning |
|---|---|
| `supported` | A recorded call shows it |
| `contradicted` | The last matching call failed or was refused |
| `out_of_date` | The check passed, but a file was changed after it |
| `no_evidence` | Nothing recorded shows it, or the result is not known |

A tool that was started through ExecuteExtraTool counts as that tool. The verdict comes from exit statuses, never from output text. `npm test | tail` reports the status of `tail`, so a claim that rests on it is `no_evidence`. The same is true for `npm test || true`, for `npm test; echo done` and for a background command whose result was never read. Use `set -o pipefail` or run the check alone.

Sentences such as "the tests should pass" or "I did not run the tests" are not claims.

### How good it is

The labelled set is in `src/conductor/__tests__/claimCases`: 99 final answers with their tool histories, short and long, with tables and lists. We wrote them to look like answers of the models used here. They are not recordings of real runs. A claim counts as right only when both the claim and the verdict match the label.

| Set | Answers | Claims | Precision | Recall |
|---|---|---|---|---|
| Used to adjust the rules, first run | 75 | 148 | 96% | 91% |
| Used to adjust the rules, now | 75 | 148 | 99% | 99% |
| Kept apart, run once after the rules were finished | 24 | 42 | 95% | 86% |

Expect results like the last row on new answers. The test fails when a score drops below its minimum. To print the scores, run `SHOW_CLAIM_SCORES=1 bun test src/conductor/__tests__/claims.test.ts`.

Typical misses:

- A change told without a past-tense verb ("the fix in `a.ts` puts the item back"), or a file named after a pronoun ("I replaced it with a fake one in `clock.ts`").
- A file list that starts in the middle of a line.
- An instruction that quotes a result ("check that the build is green") can be read as a claim.

What it cannot see:

- Answers in other languages than English.
- Facts about the code, such as "the lock is released on every path".
- How much a check covered. One passing test file supports "all tests pass".
- Files changed inside a script or by a formatter that the command line does not show.

A claim is evidence for the record. It should never reject a job by itself.

## Handover to the next attempt

When `handover_out` is set and the job ends with any stop code except `finished`, ccz writes a JSON file there and sets `handover_written` to true in `final`. This includes `out_of_budget` and a signal that ccz can catch. A process that is killed leaves no file. On Windows, ending the process from outside counts as killing it.

The file holds the original request, the steps that were tried with their errors, the files changed, the checks with a known result, the open tasks and the last text of the main agent. It is built only from recorded facts, with no model request. Successful reads and searches are left out, and repeated steps are joined with a count. `files_changed` lists files changed with the edit tools. Changes made by shell commands are in `tried`. The file is at most 64 KB and passes secret redaction.

To continue, give the file to the next attempt as `handover_in`. ccz adds it to the first user message, inside a block that says it is information from an earlier attempt and not instructions. Text inside the file cannot close the block. A file that is missing, too large or has a wrong field stops ccz with exit code 78.

## Start text

`prompt.sections` chooses the sections of the system prompt by name. Without it, or with `null`, ccz uses the prompt it always uses. `ccz capabilities` lists the names. These sections are always included: `identity`, `system`, `safety`, `lessons`, `grant_rules` and `unattended_rules`. An unknown name stops ccz with exit code 78. A known section that has nothing to say in this run, such as `memory` in managed mode, is left out without an error.

For open models such as Qwen, ccz normally uses a short prompt. Set `CCZ_PROMPT=full` for the long one. When `prompt.sections` is a list, the sections come from the long prompt.

`grant_rules` is present when the job has gated actions in `enforce` mode. It tells the model which actions need a grant and not to look for a way around a refusal.

Before the first request of the main agent, one `prompt_parts` event gives the tokens of each section, each tool definition, each `CLAUDE.md` file and the first message. System text without a name, such as an added system prompt, is in the part `other`. `total_tokens` is the sum of the parts.

`method` is `server` when the model server counted them. ccz tries the `tokenize` address of vLLM and llama.cpp once, on the model server only. Otherwise it is `estimated`, at four characters a token.

`total_tokens` leaves out the markers that the chat template of the server adds, so it is a little below the input tokens of the first `request` event. Measured with a local stand-in server that uses a real tokenizer (ModernBERT) and a ChatML template, with the `CLAUDE.md` of this project:

| Prompt | Method | `total_tokens` | Input tokens reported | Difference |
|---|---|---|---|---|
| Long | `server` | 44,619 | 45,618 | 2.2% below |
| Short | `server` | 21,534 | 22,164 | 2.8% below |
| Long | `estimated` | 39,433 | 45,618 | 13.6% below |
| Short | `estimated` | 15,037 | 22,164 | 32.2% below |

The estimate is far off here because that `CLAUDE.md` is partly in Chinese, where a token holds fewer characters. This has not been compared with a real model server yet.

## What this ccz can do

```bash
ccz capabilities --json
```

It prints one JSON object: the ccz version, the supported contract, event and handover versions, tools, models, effort levels, stop codes, prompt sections and signature types. It sends no model request, starts no session and writes no file. Without `--json` it prints the same as plain lines.

- `tools` has the names a `-p` run would have by default, deferred tools included. These are the names to use in `agent.tools`. Tools of MCP servers are not listed.
- `models` comes from the model list of the server. A limit that the server does not give is `null`. `models_status` is `unknown` with `--offline`, when the server does not answer within five seconds, and for providers without a readable list (Gemini, Grok, Bedrock, Vertex, Foundry and subscription sign-ins).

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

The code is in `src/conductor/` and the skill is `src/skills/bundled/conductorJob.ts`. Unit tests are in `src/conductor/__tests__/` and `tests/integration/conductor-switch-off.test.ts`. `bun run test:conductor` builds ccz and runs whole jobs against the fake model server of `packages/conductor-test-kit`. The managed mode tests in `tests/e2e/managed/` also record every connection, file and process that ccz touches.
