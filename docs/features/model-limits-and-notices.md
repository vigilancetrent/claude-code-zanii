# Model limits and downgrade notices

This page covers models that are not Claude, mainly self-hosted models on OpenAI-style servers. Claude providers are not affected by the limits in part one.

## Limits that follow the context window

ccz learns a model's context window from the server's `/models` answer. When the window is known, two limits follow it. When it is unknown, both stay at their fixed values.

### Output limit

ccz used to send `max_tokens` 64,000 to every unknown OpenAI-style model, whatever the size of the prompt. On a 128,000 token window a strict server refuses that once the prompt passes about 64,000 tokens.

Now the value sent is the smaller of:

- the output limit (64,000, or `OPENAI_MAX_TOKENS`, or `CLAUDE_CODE_MAX_OUTPUT_TOKENS`)
- the window, minus the estimated prompt, minus a margin of 2,048 tokens

It never goes below 1,024 tokens. The prompt estimate is the larger of the token count the server last reported and a rough count of the messages, system prompt and tool list. The limit is never raised above the value you set.

This does not apply to the ChatGPT and Kimi sign-ins, or to a model reached through another saved server (its window is not known).

### Tool result limits

A single tool result is limited to one eighth of the window, and never more than the fixed limit. The smallest value is 1,000 tokens.

| Limit | Fixed value | 32,000 window | 128,000 window | 200,000 window and above |
|---|---|---|---|---|
| Tool result kept in the conversation | 50,000 characters | 16,000 characters | 50,000 characters | 50,000 characters |
| Read | 25,000 tokens | 4,000 tokens | 16,000 tokens | 25,000 tokens |
| MCP result | 25,000 tokens | 4,000 tokens | 16,000 tokens | 25,000 tokens |

The window used is the one of the main model of the session.

A value you set yourself is used as it is: `toolResultMaxChars` in settings, `CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS`, `MAX_MCP_OUTPUT_TOKENS`.

When output is cut, the model is told the limit and how to get the rest. A long tool result is saved to a file, and the message gives the path and says to read it with offset and limit. Read says to use offset and limit. An MCP result says to use the server's paging or filtering tools.

## Notices when something was lowered

These things used to happen without a word to the user. Now each one shows a one-line notice the first time it happens for a model in a session. The model does not see the notice. In print mode (`-p`) the line goes to standard error once.

| What happened | Notice |
|---|---|
| Thinking passed the limit on a qwen or glm model. The request is resent without thinking and thinking stays off for some requests. | thinking was cut off |
| The server refused `reasoning_effort`, or the field that turns thinking off. The field is changed or left out and the request is sent again. | the parameter was lowered or is no longer sent |
| The model turned out to read text only. Images are left out and the request is sent again. | images were left out |

What is sent to the model, and when, is the same as before.

### Thinking limit settings

Two fields on a saved server in `providerProfiles` control the thinking limit:

```json
{
  "providerProfiles": {
    "qwen": {
      "baseUrl": "http://10.0.0.5:8135/v1",
      "thinkingLimitChars": 120000,
      "thinkingPauseRequests": 2
    }
  }
}
```

- `thinkingLimitChars`: characters of thinking allowed before the reply is stopped. Default 32,000. `0` removes the limit.
- `thinkingPauseRequests`: how many requests thinking stays off after a cut. Default 6. `0` keeps thinking on.

### Refused parameters are remembered

When a server refuses `reasoning_effort` or the thinking-off field, ccz stores that in `cache/refused-parameters.json` in the ccz config folder. The entry is keyed by server address and model. The next session reads it and does not send the refused request again.

An entry expires after 7 days, so a server upgrade is picked up. Delete the file to forget everything at once.

### /effort tells the truth

When the current model has no effort control (Grok, the Kimi sign-in, older Claude models), `/effort` and the effort panel used to report "Set effort level". Now `/effort` says that effort is not sent to that model, and the stored level is not changed. The panel does not open for such a model.

## Where the code lives

- `src/services/api/openai/outputBudget.ts`: output limit calculation.
- `src/utils/model/windowScaledLimits.ts`: tool result limit calculation and the known window lookup.
- `src/utils/toolResultStorage.ts`, `src/utils/mcpValidation.ts`, `packages/builtin-tools/src/tools/FileReadTool/limits.ts`: where the limits are applied.
- `src/utils/model/downgradeNotices.ts`: records a downgrade and decides whether to show it.
- `src/hooks/notifs/useDowngradeNotices.ts`: shows the notice in the interactive screen.
- `src/services/api/openai/thinkingLimit.ts`: thinking limit and its profile fields.
- `src/services/api/openai/refusedParameters.ts`: the refused parameters cache.
- `src/services/api/openai/index.ts`: the request path that calls all of the above.
- `src/commands/effort/effort.tsx`: the `/effort` message.

## Tests

```
bun test src/services/api/openai/__tests__/outputBudget.test.ts
bun test src/utils/model/__tests__/windowScaledLimits.test.ts
bun test src/utils/model/__tests__/downgradeNotices.test.ts
bun test src/services/api/openai/__tests__/refusedParameters.test.ts
bun test src/services/api/openai/__tests__/thinkingLimit.test.ts
bun test src/commands/effort/__tests__/effortNotSentMessage.test.ts
```
