# Testing

## Unit and integration tests

Run `bun test` for everything that matches `*.test.ts`. Run `bun run precheck` before committing.

## End-to-end terminal tests

The files in `tests/e2e/*.e2e.ts` start the real CLI from source in a pseudo-terminal, type keys like a user and assert on the rendered screen. Bun's default test pattern only picks up `.test`, `_test`, `.spec` and `_spec` files, so these never run as part of `bun test`.

```bash
bun run test:e2e
bun test --timeout 300000 ./tests/e2e/session.e2e.ts -t "Ctrl+C"
bun test --todo --timeout 300000 ./tests/e2e/session.e2e.ts
```

How it works:

- `tests/e2e/harness.ts` spawns `bun run src/entrypoints/cli.tsx` with the same MACRO defines and feature flags as `bun run dev`, through `bun-pty`. Output is fed into `@xterm/headless`, so `screenText()` and `waitForText()` read the screen a user would see.
- Each session starts a fake OpenAI-compatible server with `Bun.serve` on a random port of 127.0.0.1. The CLI runs with `CLAUDE_CODE_USE_OPENAI=1`, `OPENAI_MODEL=fake-model` and a fresh temp directory for `CLAUDE_CONFIG_DIR`, `HOME` and `USERPROFILE`, so no real model is called and your own config is never read or written. Onboarding and folder trust are pre-seeded in the temp config.
- Pass `reply` to `start()` to control what the fake model streams (text, slow chunks, or a tool call). `requests()` returns every body the server received, and `requestsWithUserText(text)` returns only main-loop requests whose last user message contains the text.
- The `reply` handler also gets the request `headers`. `tests/e2e/agents.e2e.ts` sets `CLAUDE_CODE_GATEWAY_HINT_HEADERS=1` and tells sub-agent requests apart by `x-claude-code-request-class` starting with `agent:`. It sets `CLAUDE_CODE_TEST_PANEL_GRACE_MS` to shorten the 30 second wait before a finished agent leaves the panel; the CLI reads that variable only for this purpose.
- `stop()` kills the whole process tree and deletes the temp directory. Every scenario calls it from `afterEach`, so it also runs when a test fails.

A full run takes several minutes on Windows because each scenario starts a fresh CLI. Scenarios marked `test.todo` describe a known bug and run only with `--todo`.
