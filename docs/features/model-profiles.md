# Model profiles

A model profile is one small JSON file per server address and model. It says what the model can do and which setup ccz should use for it. It works for OpenAI-style servers that use an API key (`CLAUDE_CODE_USE_OPENAI=1`). Accounts signed in through `OPENAI_AUTH_MODE` and other providers have no profile.

Nothing changes for a user who has no profile. ccz never creates one on its own and never calls a server to fill one. A profile exists only after you run one of the commands below, or after a benchmark writes its result.

## Where the file lives

`<ccz config home>/model-profiles/<host>_<model>_<hash>.json`, for example `~/.zaniicode/model-profiles/host-8140_muse_0123456789ab.json`.

The hash comes from the server address and the model name, so two models on one address get two files. The address is stored without user name, password or query string. The file never holds an API key or token. A file that cannot be read or does not fit the format counts as "no profile".

The current model is `OPENAI_MODEL` on `OPENAI_BASE_URL` (or `https://api.openai.com/v1` when no address is set). Every command takes `--model <name>` to name another model on the same address.

## The four parts

| Part | Filled by | Holds |
|---|---|---|
| `declared` | `ccz probe-model`, from the cached model list of the server | `contextWindow`, `maxOutput`, `readAt` |
| `observed` | `ccz probe-model` | One answer per probe (`yes`, `no` or `unknown`) with the time it was probed, and the seconds the first request took |
| `measured` | The benchmark, through `recordMeasuredResult` | A list of results: `taskSet`, `passes`, `runs`, `passRate`, `build`, `measuredAt` |
| `chosen` | `ccz model-profile set` | `promptStyle` (`lean` or `full`) and `completionChecks` |

Only `chosen` changes how ccz behaves. The other three parts are facts for you to read.

## Commands

### `ccz probe-model`

Sends five short requests to the configured server and model, prints the answers and the path of the file, and saves them under `observed`. It runs only when you run it, and it spends a few tokens on your server. Options: `--model <name>`, `--timeout <seconds>` (time limit per request, default 30), `--json`.

| Probe | `yes` means |
|---|---|
| `nativeToolCall` | Given one simple tool and asked to use it, the model returned a tool call |
| `forcedToolChoice` | With `tool_choice` naming the tool, the model returned that tool call |
| `jsonSchemaOutput` | With `response_format` of type `json_schema`, the answer was valid JSON of that shape |
| `reasoningEffort` | The server accepted `reasoning_effort` |
| `reasoningContent` | An answer carried reasoning text (`reasoning_content`, `reasoning` or inline `<think>` tags) |

`no` means the server answered and the model did not do it, or the server refused the request with HTTP 400 or 422. `unknown` means the probe could not tell: a network error, a time out, another HTTP error, or an answer with no message. A failure is never recorded as `no`. The first request is a plain one. When it fails, every probe is `unknown` and no further request is sent. `reasoningContent: no` only means no reasoning came back on these short requests.

The command never prints the API key. It reads the key from `OPENAI_API_KEY`, or from the matching server profile.

### `ccz model-profile show`

Prints the profile of the current model, or one line saying none exists. `--json` prints the path and the record.

### `ccz model-profile set`

```
ccz model-profile set prompt=lean
ccz model-profile set prompt=full checks=evidence,intentNudge
ccz model-profile set prompt=auto checks=none
```

`prompt` takes `lean`, `full` or `auto` (`auto` removes the choice). `checks` takes `none` or a comma list of `evidence`, `intentNudge` and `finalCheck`. It creates the file when there is none. Restart ccz for a running session to pick up the change.

### `ccz setup-report`

Has a "Model profile" section with the four parts, or one line saying no profile exists and how to create one. When the profile decides the prompt style, the "Prompt style" line says so.

## How the profile is used

Prompt style, first match wins:

1. `CCZ_PROMPT=lean|full`
2. The `prompt` field of the matching server profile (`providerProfiles`)
3. `chosen.promptStyle` of the model profile
4. The built-in list of open model names

Completion checks (`src/query/completionChecks.ts`): a check named in `chosen.completionChecks` counts as switched on for that model. The settings and environment switches still win: a check set to `true` in `completionChecks` settings or by its environment variable is on, and a check set to `false` in settings stays off even when the profile names it.

## Server profiles match by model

A server profile in `providerProfiles` that names a `model` now applies only when the address and the model both match the current ones (`OPENAI_BASE_URL` and `OPENAI_MODEL`). Two models on one address can so have different temperature, thinking and prompt settings. A profile with no `model` matches the address for every model, as before. When `OPENAI_MODEL` is not set, the first profile on the address matches, as before.

## Writing benchmark results

```ts
import { recordMeasuredResult } from 'src/utils/model/modelProfile.js'

const path = recordMeasuredResult({
  server: 'http://host:8140/v1',
  model: 'muse',
  taskSet: 'hard-practice',
  passes: 4,
  runs: 6,
  build: '2.14.47',
})
```

It writes into `measured` of that model's profile and returns the file path. A result with the same task set and build replaces the earlier one. Other parts of the profile are kept. It throws when `runs` is not a whole number above zero, when `passes` is not between 0 and `runs`, or when the file cannot be written. An optional second argument names another folder, for tests.

## Where the code lives

| File | Job |
|---|---|
| `src/utils/model/modelProfile.ts` | The record type, file naming, parser, atomic write, `recordMeasuredResult`, `currentModelProfile` |
| `src/services/api/openai/modelProbes.ts` | The probes. The network call is a parameter, so tests pass a fake |
| `src/cli/handlers/modelProfile.ts` | The three commands and the text shown in `setup-report` |
| `src/utils/model/leanMode.ts` | `chooseLeanMode` reads `chosen.promptStyle` |
| `src/query/completionChecks.ts` | `withProfileChecks` adds the chosen checks |
| `src/utils/model/serverProfile.ts` | `pickServerProfile` matches by address and model |
