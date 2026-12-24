---
name: zanii-connect
description: >-
  Connect AI agents to 400+ SaaS apps through Zanii Connect — one OAuth per app,
  tokens stored and auto-refreshed per tenant, every app exposed as an MCP tool.
  Use whenever a task involves giving an agent real-world actions (send a Gmail,
  create a calendar event, read a sheet, send a WhatsApp message or template...),
  the MCP endpoint at vault.zanii.agency, the `zanii-connect` SDK (pip/npm), or
  connecting/executing against a user's linked accounts.
---

# Zanii Connect — the action runtime for AI agents

Zanii Connect is a multi-tenant hub: a user clicks "Connect Gmail" once, the OAuth
token is stored encrypted and auto-refreshed, and every connected app becomes a
tool an AI agent can call. One registry, many consumers (Claude, OpenAI, Cursor,
custom agents) — through a single MCP endpoint or a REST API.

- **Base URL:** `https://vault.zanii.agency/api/v1`
- **MCP endpoint:** `POST https://vault.zanii.agency/api/v1/mcp` (JSON-RPC 2.0)
- **SDKs:** `pip install zanii-connect` · `npm install zanii-connect`
- **Docs:** `https://vault.zanii.agency/api/docs`

## The two ways an agent connects

1. **MCP (preferred for agents)** — point any MCP client at the endpoint with an
   `X-API-Key` header. The agent gets `tools/list`, `tools/call`, and
   `resources/list` (the user's connections) automatically. See `reference/mcp.md`.
2. **REST / SDK** — `POST /tools/execute` with `{action, connection_id, parameters}`,
   or the `ZaniiClient`. See `reference/api.md` and `reference/sdk.md`.

## Core workflow (memorize this)

1. **Authenticate.** Three ways, all yielding a tenant-scoped identity:
   - **User (JWT):** `Authorization: Bearer <jwt>` from `POST /auth/login` (email +
     password) **or** "Continue with Zanii ID" — the browser hits `GET /auth/zanii/login`,
     signs in at `ids.zanii.agency`, and the vault mints the same JWT (no password held).
   - **Agent (API key):** `X-API-Key: nsk_...` from `POST /auth/keys`, scoped.
   - **Agent (Zanii ID token):** a Zanii ID access token minted for the vault resource
     (`aud = https://vault.zanii.agency/mcp`) works as `Authorization: Bearer <token>`
     on REST and MCP, acting as the user it was issued to.
   Reads need auth; nothing is anonymous.
2. **Find the connection.** Every tool call needs a `connection_id` — the user's
   linked account for that provider. List them via `GET /connect/connections`
   (REST) or `resources/list` (MCP). If none exists, start one with
   `POST /connect {provider, redirect_url}` and send the returned `url` to a browser.
   **WhatsApp is the exception:** it uses Embedded Signup, not a redirect (`reference/api.md`).
3. **Discover tools.** `GET /tools` (REST) or `tools/list` (MCP) returns every
   action with its JSON-Schema parameters. `connection_id` is a required input.
4. **Execute.** Call the action with its `connection_id` + params. Reads return
   data immediately. **Writes that are `requires_confirmation` do NOT run** — they
   return an `approval_url` a human must confirm (see below).

**MCP quickstart:**
```jsonc
// POST /api/v1/mcp   (header: X-API-Key: nsk_...)
{"jsonrpc":"2.0","id":1,"method":"tools/call",
 "params":{"name":"gmail.sendEmail",
           "arguments":{"connection_id":"<id>","to":"a@b.co","subject":"Hi","body":"..."}}}
```

**SDK quickstart (Python):**
```python
from zanii_connect import ZaniiClient
nc = ZaniiClient(api_key="nsk_...")
conn = nc.connections()["connections"][0]["id"]
res = nc.execute("gmail.sendEmail", conn, {"to":"a@b.co","subject":"Hi","body":"..."})
if res.get("requires_approval"):
    print("Human must confirm:", res["approval_url"])
```

## Rules you MUST follow

1. **Every tool call needs a `connection_id`.** It scopes the call to one linked
   account. Discover it first (connections list / MCP resources) — never guess.
2. **Writes are gated.** Actions flagged `requires_confirmation` (send email, create
   event, delete file, charge a card...) return `status:"pending"` + an
   `approval_url` / `approval_id` instead of executing. A human approves via the
   link or `POST /tools/approval {approval_id, approved:true}`. Surface the link;
   do not try to bypass the gate.
3. **Scope agent keys narrowly.** API-key `scopes` support `*` (all),
   `provider.*` (e.g. `gmail.*`), and exact `provider.action`. The MCP/REST layer
   rejects any call outside the key's scope. Give an agent the least it needs.
4. **Idempotency for retries.** Pass an `Idempotency-Key` header on `execute` so a
   retried send isn't duplicated.
5. **Reads may be cached; writes invalidate that cache** for the connection —
   don't build your own cache assuming stale reads.
6. **Never store raw tokens.** The vault holds them, encrypted, per tenant. You
   only ever hold a `connection_id`. Provider tokens never leave the vault.
7. **Tenant isolation is absolute.** A key/JWT only ever sees its own org's
   connections, executions, and secrets.
8. **Read `detail` on any failure.** It carries the provider's real reason
   (e.g. `provider 404: Requested entity was not found.`) and is never an empty
   string. Surface or log it; don't retry blindly and don't guess at causes.
9. **Stop on permanent errors.** `provider 400 ... refresh the access token` that persists
   means the user must reconnect; polling will not fix it. A monthly-quota `429` will not
   clear on retry either. Retry timeouts, `5xx` and `circuit open`, with backoff.
10. **WhatsApp has a 24-hour window.** Free-form sends work only within 24h of the
    customer's last message. Outside it, use `whatsapp.sendTemplate`.

## Load these references when the task needs depth

- `reference/api.md` — the full REST API (auth, connections, tools, approvals,
  secrets, users/roles, org, logs, proof-of-action).
- `reference/mcp.md` — the MCP JSON-RPC surface (initialize, tools, resources) and
  a ready-to-paste client config.
- `reference/actions.md` — the action catalog: all 36 Google actions, WhatsApp, LinkedIn, X + every other
  provider, with parameters.
- `reference/sdk.md` — the Python and TypeScript SDKs, method by method.
- `reference/patterns.md` — common flows and the mistakes agents make.
