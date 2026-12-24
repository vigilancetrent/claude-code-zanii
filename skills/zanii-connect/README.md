# zanii-connect skill

A self-contained skill that teaches any LLM / AI agent how to use **Zanii Connect**
(vault.zanii.agency) — connecting to SaaS apps, executing actions via MCP or REST,
the approval gate, quotas, WhatsApp Embedded Signup, scoped keys, Zanii ID SSO, real provider error messages, and the SDKs.

## Give it to another LLM

- **Claude Code / Claude Desktop:** copy this `zanii-connect/` folder into
  `.claude/skills/` (project or `~/.claude/skills/`). It auto-loads by its
  `description` when a task fits.
- **Any other LLM / agent:** paste the contents of `SKILL.md` into the system
  prompt or context. It references the `reference/*.md` files — include the ones the
  task needs (or all of them for full coverage).
- **Cursor / IDE agents:** add `SKILL.md` as a rule/context file.

## Layout
- `SKILL.md` — overview, core workflow, the rules an agent must follow. Start here.
- `reference/api.md` — the REST API.
- `reference/mcp.md` — the MCP JSON-RPC surface + client config.
- `reference/actions.md` — the full action catalog (36 Google actions, WhatsApp, LinkedIn, X + others).
- `reference/sdk.md` — Python & TypeScript SDKs.
- `reference/patterns.md` — flows and common mistakes.

Everything points at the live production endpoint
`https://vault.zanii.agency/api/v1`. An agent needs a key (`nsk_...`) from
`POST /auth/keys` to do anything beyond reads.
