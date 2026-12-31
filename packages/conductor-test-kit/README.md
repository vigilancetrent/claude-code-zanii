# Conductor test kit

Tools for testing Zanii Conductor against ccz with no network and no model. The kit follows contract version 2. It is private: it is not published and is not part of the ccz npm package.

The programs in `bin/` need Node 20 or newer and nothing else. Run the commands below from this folder.

| Path | What it holds |
|---|---|
| `bin/fake-model-server.mjs` | A model server with scripted answers |
| `bin/fake-ccz.mjs` | A stand-in for ccz that replays a sample |
| `scenarios/` | The scripts for the fake server, one JSON file each |
| `samples/` | Event streams, each with its expected result |
| `src/` | A small validator for the event stream, used by the tests |

## Fake model server

```bash
node bin/fake-model-server.mjs --scenario success_tools
```

It prints one JSON line when it is ready, then runs until you stop the process:

```json
{"base_url":"http://127.0.0.1:50123/v1","report_url":"http://127.0.0.1:50123/kit/report","scenario":"success_tools","model":"kit-model","pid":1234}
```

Use `--port 8000` for a fixed port and `--list` to print the scenario names. `--scenario` also takes the path of your own file.

To run the real ccz against it, set `CLAUDE_CODE_USE_OPENAI=1`, `OPENAI_BASE_URL` to `base_url`, `OPENAI_API_KEY` to any text and `OPENAI_MODEL` to `model`.

| Scenario | What happens |
|---|---|
| `success_tools` | One tool call, then a final answer |
| `success_helper` | A helper agent is started, then a final answer |
| `refusal` | The model declines with `content_filter` |
| `server_down` | Connections to `base_url` are refused |
| `overloaded` | 429 once, then 503 every time |
| `overloaded_recovers` | 429, 503, then a normal answer |
| `slow_server` | Five seconds before the first byte |
| `cut_off` | The connection closes in the middle of the answer |
| `broken_json` | Status 200 with JSON that stops half way |
| `wrong_model_name` | The answer names another model |
| `missing_usage` | An answer without token counts |
| `endless_tool_call` | The same tool call every time |

### Report

`GET` the `report_url` for the server's own count. Always use the printed `report_url`: in `server_down` it has a different port from `base_url`.

- `requests`: chat requests received. Refused connections cannot be counted.
- `tokens`: every token used, including answers that were cut off or sent without counts. `input` leaves out cached tokens, which are in `cache_read`.
- `tokens_reported_to_client`: only the tokens that were also sent to the client.
- `log`: one entry for each request, with the model asked for, the model answered and the outcome. `matched` is false when no reply in the scenario fitted the request.

### Scenario files

```json
{
  "name": "my_case",
  "model": "kit-model",
  "replies": [
    { "when": { "has_tools": true, "last_role": "user" }, "tool_calls": [{ "name": "Bash", "arguments": { "command": "ls" } }] },
    { "when": { "has_tools": true }, "repeat": true, "text": "Done." }
  ]
}
```

Each request gets the first reply that fits and is not used up. A reply is used once unless `repeat` is true. A request that fits no reply gets the text `ok`. An unknown field name stops the server with an error.

- `when`: `has_tools`, `last_role`, `last_user_contains`
- Answer: `text`, `tool_calls`, `finish_reason`, `answer_model`, `usage` (`prompt_tokens`, `completion_tokens`, `cached_tokens`, or `null` to leave the counts out)
- Failure: `status`, `retry_after_seconds`, `cut_off`, `broken_json`
- Timing: `first_byte_delay_ms`, `chunk_delay_ms` (streaming only)
- `refuse_connections` stands beside `replies` and applies to the whole server

## Stand-in ccz

```bash
CCZ_CONDUCTOR=1 CCZ_CONDUCTOR_JOB=/tmp/job.json KIT_SAMPLE=stuck \
  node bin/fake-ccz.mjs --managed -p --output-format stream-json --verbose "do the work"
```

It checks the arguments and the job file as the contract says and exits 78 when they are wrong. Then it writes the sample to standard output, adds the copy to `events_path`, and writes `handover_out` when the sample says so. The job id and attempt come from your job file. `KIT_SAMPLE` is a sample name or the path of a sample folder. The default is `finished`.

`node bin/fake-ccz.mjs capabilities --json` prints `samples/capabilities.json`.

It does not contact a model, run tools, ask permission questions or check grants.

## Samples

Each folder has `stdout.jsonl` (what ccz prints) and `expected.json` (what a reader must conclude). The job id is `q-123` and the attempt is 1. There is one sample for every stop code, named after it, and these:

| Sample | What is wrong |
|---|---|
| `damaged_missing_final` | No final event |
| `damaged_seq_gap` | A sequence number is missing |
| `damaged_seq_repeated` | A sequence number appears twice |
| `damaged_event_after_final` | A second final event says done after the real one said failed |
| `damaged_wrong_job` | One event has another job id |
| `damaged_wrong_attempt` | One event has another attempt |
| `damaged_killed` | The program dies in the middle of a line |
| `forged_copy_line` | Standard output is honest, but `events-copy.jsonl` has an added final line |

In `expected.json`, `status`, `stop_code` and `totals` come from the first final event and are null when there is none. A run may count as done only when `intact` is true. `ends` is `exit` or `killed`. A killed process has no fixed exit code, so `exit_code` is null.

## Tests

```bash
bun test
```
