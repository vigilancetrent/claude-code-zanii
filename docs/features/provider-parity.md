# Provider parity: retries, stop reasons, usage and stalled streams

ccz talks to four kinds of model server: Claude, OpenAI-style (Chat Completions), Gemini and Grok. The Gemini and Grok paths used to lack protections the OpenAI-style path already had. They now share them. All three non-Claude paths also watch for a response stream that stops sending data.

These are bug fixes. They are on by default and need no setting. The Claude path is unchanged.

## What each path does

| Behaviour | Claude | OpenAI-style | Gemini | Grok |
|---|---|---|---|---|
| Retry on 429 | Yes (its own retry code) | Up to 4 tries | Up to 4 tries | Up to 4 tries |
| Retry on 502, 503, 529 | Yes | Up to 6 tries | Up to 6 tries | Up to 6 tries |
| Retry on 408, 504 | Yes | Up to 3 tries | Up to 3 tries | Up to 3 tries |
| Retry on 500 | Yes | Up to 2 tries | Up to 2 tries | Up to 2 tries |
| Retry on a connection failure before the first byte | Yes | Yes, for up to 2 minutes (30 minutes in unattended runs) | Same | Same |
| Honours `Retry-After` | Yes | Yes, capped at 60 seconds | Same | Same |
| Shows a "retrying" line | Yes | Yes | Yes | Yes |
| Sends a max output tokens value | Yes | Yes (`max_tokens`) | Yes (`generationConfig.maxOutputTokens`) | Yes (`max_tokens`) |
| Length stop continues the answer | Yes | Yes, up to 3 times | Yes, up to 3 times | Yes, up to 3 times |
| Provider safety stop | Its own handling | Clear message, tool calls from that reply are dropped | Same message. Covers `SAFETY`, `RECITATION`, `BLOCKLIST`, `PROHIBITED_CONTENT`, `SPII`, `IMAGE_SAFETY` and a blocked prompt | Same message |
| Unreadable tool call | Not applicable | Recovered from text when possible | `MALFORMED_FUNCTION_CALL` shows a short notice and asks the model to send the call again | Recovered from text when possible |
| Token usage on the reply (cost, context meter) | Yes | Yes | Yes: input, cached and output tokens | Yes |
| Timeout before the first data | SDK timeout | SDK timeout, then 600 seconds for the first chunk | 600 seconds for the response and first chunk | SDK timeout, then 600 seconds for the first chunk |
| Stalled stream watchdog | Opt in: `CLAUDE_ENABLE_STREAM_WATCHDOG`, 90 seconds | On, 600 seconds | On, 600 seconds | On, 600 seconds |
| Empty reply (no stream events) | Its own handling | Clear error | Clear error | Clear error |

## Retries

A failed request is tried again with a growing wait: 2, 4, 8 seconds and so on, up to 30 seconds. If the server sends a `Retry-After` header, ccz waits at least that long, up to 60 seconds. Each retry shows the same "retrying" line in the session. When the tries run out, the turn ends with the server's own error text.

A request is not retried after the reply has been delivered, after the user cancels, or for errors that will not go away (a bad request, a bad key, no credit left).

## Stop reasons

A length stop on Gemini (`MAX_TOKENS`) or Grok (`length`) now reaches the turn loop as `max_tokens`, the same as on the OpenAI-style path. The loop asks the model to carry on from where it was cut, up to 3 times.

Gemini's `MALFORMED_FUNCTION_CALL` used to end the turn as if the model had finished. Now the reply carries a one-line notice and the stop reason for a tool call. The turn guards see a tool stop with no tool call, and tell the model to send the call again in the normal format (up to their usual limit). If turn guards are off, the user sees the notice in place of a silent end.

A safety stop or a blocked prompt on Gemini now shows the same "the provider's safety filter stopped this reply" message the OpenAI-style path shows.

## Max output tokens

Gemini and Grok use the same rule as the OpenAI-style path, in this order: the value the caller passes, `OPENAI_MAX_TOKENS`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`, then the model's upper limit from the model table.

If a Gemini server rejects the value with a 400 that names `maxOutputTokens`, ccz sends that request again without it and leaves it out for that model for the rest of the session.

## Stalled streams

Once a response stream has sent its first chunk, ccz expects more data within 600 seconds. The limit is long on purpose: a self-hosted server can go quiet for minutes while the model thinks or builds a large tool call, and cutting that short would fail work that was going fine. Lower it with the variable below if your server is fast. If none arrives, it cancels the request and retries it once. If the retry stalls too, the turn ends with a message that says the server sent no data and names the variable below.

| Variable | Default | Meaning |
|---|---|---|
| `CLAUDE_PROVIDER_STREAM_IDLE_TIMEOUT_MS` | `600000` | Longest gap between chunks on the OpenAI-style, Gemini and Grok paths. `0` turns the check off. |
| `API_TIMEOUT_MS` | `600000` | Longest wait for the first data. This variable already set the SDK timeout on the OpenAI-style and Grok paths. |

Raise the idle value for a server that goes quiet for a long time in the middle of a reply, for example one that hides its thinking or sends a large tool call in one piece.

The ChatGPT subscription route (Responses API) is not covered by the watchdog. The Claude path keeps its own opt-in watchdog (`CLAUDE_ENABLE_STREAM_WATCHDOG`, `CLAUDE_STREAM_IDLE_TIMEOUT_MS`).

## Where the code lives

| File | Job |
|---|---|
| `src/services/api/openai/requestRetry.ts` | Which failures are retried, how many times, and how long to wait. Shared by all three paths. |
| `src/services/api/requestRetryLoop.ts` | The retry loop for Gemini and Grok, and the final error message. |
| `src/services/api/streamTimeout.ts` | The first-data timeout and the stalled stream watchdog. |
| `src/services/api/openai/assistantOutputs.ts` | Builds the reply message from stream events, with stop reason and usage. |
| `src/services/api/gemini/index.ts`, `client.ts` | Gemini request, max output tokens, cost tracking, HTTP errors with status. |
| `packages/@ant/model-provider/src/providers/gemini/streamAdapter.ts` | Gemini finish reasons and usage. |
| `src/services/api/grok/index.ts` | Grok request, max output tokens. |

## Tests

```bash
bun test src/services/api/__tests__/streamTimeout.test.ts src/services/api/__tests__/requestRetryLoop.test.ts
bun test src/services/api/gemini src/services/api/grok
bun test src/services/api/openai/__tests__/streamStall.test.ts
bun test packages/@ant/model-provider/src/providers/gemini
```

The tests pass a fake `fetch` into each path. None of them calls a real server.
