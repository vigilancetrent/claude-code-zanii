# Helper models

Helper agents (Explore, Plan, custom agents) and small side tasks (titles, summaries, hook prompts) each need a model. On an OpenAI-style server such as LiteLLM, vLLM or Ollama, ccz now keeps them on models the server really serves, and lets you choose which.

This page covers the `openai` provider when you use a server address and key. ChatGPT sign-in and Kimi sign-in have their own model catalogs and are not changed. Claude, Bedrock, Vertex and Foundry are not changed.

## How a tier name is resolved

Built-in agents ask for a tier: `haiku`, `sonnet` or `opus`. On an OpenAI-style server the tier becomes, in this order:

1. `OPENAI_DEFAULT_<TIER>_MODEL`, if set. `ANTHROPIC_DEFAULT_<TIER>_MODEL` is still read after it, as before.
2. The model you picked with `/model`, `--model` or the `model` setting, unless that pick is itself a tier name.
3. `OPENAI_MODEL`.

So with no tier variable set, a helper runs on the same model as the main conversation. It no longer ends up on a Claude id or a `gpt-*` default that a self-hosted server does not have.

If none of the three is set, ccz has no server model to use and the old defaults apply. Set `OPENAI_MODEL` to avoid that.

## Startup check

When ccz starts it asks the server for its model list (`GET /models`). Once the list arrives, ccz compares these names against it:

- `CLAUDE_CODE_SUBAGENT_MODEL`
- `OPENAI_DEFAULT_HAIKU_MODEL`, `OPENAI_DEFAULT_SONNET_MODEL`, `OPENAI_DEFAULT_OPUS_MODEL`
- the `planModel` setting
- the `sideTaskModel` setting

For each name the server does not list, you see one warning in the notification line. It names the variable, the missing model and the models the server does list. The model never sees this warning. If the list cannot be fetched, nothing is shown. The check never blocks startup. Tier names such as `haiku` are skipped, because they resolve as described above.

The check runs in the interactive screen only. Print mode (`-p`) shows no warning, but the fallback below still applies.

## Fallback

While the server list is known, a helper model that is not on it is replaced by the main model for that call, so the helper still runs. This covers helper agents, the plan mode model and the side task model. Each replaced name is recorded once per session as a `helper_model_fallback` event in `harness-events.jsonl` in the ccz config folder.

## Choosing the side task model

Set `sideTaskModel` in `settings.json` to a model name:

```json
{ "sideTaskModel": "qwen-small" }
```

It is unset by default. When set, it is the model for small side tasks on the OpenAI-style, Gemini and Grok providers. It wins over `OPENAI_SMALL_FAST_MODEL` and `GEMINI_SMALL_FAST_MODEL`. When unset, side tasks use the tier rules above, which means the main model unless you set `OPENAI_DEFAULT_HAIKU_MODEL` or `OPENAI_SMALL_FAST_MODEL`.

Side tasks read parts of your conversation. If your server routes the side task model name to another provider, that provider sees conversation content. Pick a model hosted where you are happy for that content to go.

## Choosing a model for an agent

In the agent wizard (`/agents`), on an OpenAI-style server with a known model list, the model step offers "Inherit from parent" and each model the server lists. On other providers it still offers Sonnet, Opus, Haiku and Inherit.

`CLAUDE_CODE_SUBAGENT_MODEL` still sets the model for agents that do not name one.

## Where the code lives

- `src/utils/model/helperModels.ts`: tier resolution, the check, the fallback and the server list.
- `src/utils/model/model.ts`: `getDefaultHaikuModel` and friends, `getSmallFastModel`, plan mode model.
- `src/utils/model/agent.ts`: `getAgentModel` and the wizard options.
- `src/utils/model/modelCapabilities.ts`: fetches the server list.
- `src/hooks/notifs/useHelperModelWarnings.ts`: shows the warnings.
- Tests: `src/utils/model/__tests__/helperModels.test.ts`.
