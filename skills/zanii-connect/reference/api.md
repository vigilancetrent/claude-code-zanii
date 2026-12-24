# Zanii Connect — REST API

Base URL `https://vault.zanii.agency/api/v1`. JSON in/out. All non-health routes
need auth.

## Auth
- **User (JWT):** `POST /auth/login {email, password[, mfa_code]}` → `{token}`.
  Send as `Authorization: Bearer <token>`.
- **Agent (API key):** `POST /auth/keys {name, scopes?}` → `{key}` (`nsk_...`, shown
  once). Send as `X-API-Key: nsk_...`. `scopes` support `*`, `provider.*`, exact
  `provider.action`. Omit `scopes` for full access.
- **User (Zanii ID SSO):** send the browser to `GET /auth/zanii/login`; after signing in
  at `ids.zanii.agency` it returns via `/auth/zanii/callback` and lands on the frontend
  with the same vault JWT. Runs alongside password login. Zanii ID lifecycle events
  arrive at `POST /webhooks/zanii-id` (HMAC-signed): `user.deleted` erases the local
  user, `consent.revoked` deactivates, `user.email_changed` refreshes the email.
- **Agent (Zanii ID access token):** a token minted for the vault resource
  (`aud = https://vault.zanii.agency/mcp`) is accepted as `Authorization: Bearer <token>`
  on every route (REST + MCP) and resolves to the user it was issued to.
- **Who am I:** `GET /auth/me` → `{user, organization, role, permissions, auth_type}`.
- Account: `POST /auth/signup`, `/auth/password/{forgot,reset,change}`,
  `/auth/verify/{request,confirm}`, `/auth/mfa/{enroll,enable,disable}`.
- Keys admin: `GET /auth/keys`, `DELETE /auth/keys/{id}` (soft-revoke).

## Connections (the user's linked accounts)
- `POST /connect {provider, redirect_url}` → `{url}`. Open `url` in a browser to run
  OAuth; on completion the connection is created and the browser returns to
  `redirect_url`. (Use a popup — see patterns.)
- **WhatsApp:** `POST /connect` refuses it. `GET /connect/whatsapp/config` →
  `{app_id, config_id, graph_version}` launches Meta's Embedded Signup popup; then
  `POST /connect/whatsapp/embedded {code, phone_number_id, waba_id}` → `{connection_id, ...}`.
- `GET /connect/connections` → `{connections:[{id, provider, provider_account_email,
  scopes, status, expires_at, created_at}]}`. **`id` is the `connection_id`.**
- `GET /connect/connections/health` → per-connection health + `needs_reauth`.
  ⚠️ Not reliable for OAuth providers: it uses the token expiry saved at connect time, so
  working auto-refreshed connections also show `expired`. `status` can likewise stay
  `connected` after the grant dies. The real test is a cheap read (e.g. `gmail.getProfile`).
- `DELETE /connect/connection/{id}` — disconnect (revokes + deletes tokens).
- `PATCH /connect/connection/{id}/share?shared=true` — share with the whole org.

## Tools (execute actions)
- `GET /tools[?provider=gmail]` → every action, MCP-shaped (name, description,
  input_schema).
- `GET /tools/{name}` → one action's schema.
- `POST /tools/execute {action, connection_id, parameters}` (header
  `Idempotency-Key` optional) →
  - read/allowed: `{result, status:"success", execution_id}`
  - confirmation-required: `{status:"pending", requires_approval:true, approval_id,
    approval_url, preview}` — **it did NOT run yet.**
  - each successful execution carries `receipt_hash` + `proof_url` in its history.
- `POST /tools/execute_async` → `{job_id}`; poll `GET /jobs/{id}`.
- `GET /tools/approvals[?status=pending]` → the org's approval queue.
- `POST /tools/approval {approval_id, approved[, run_at]}` → approve/reject (executes on
  approve). Add `run_at` (ISO 8601 UTC, ≤ 7 days ahead) to approve now and execute later:
  returns `{status:"scheduled", job_id, run_at}`; poll `GET /jobs/{id}`. Or a human clicks the
  `approval_url` page.

## Secrets (per-tenant vault)
- `GET /secrets` (names only) · `PUT /secrets {name, value}` · `DELETE /secrets/{name}`.

## Org, users, roles
- `GET /org`, `GET /org/usage`, `PATCH /org` (admin; plan, status and quota
  changes write an `org.update` audit row with who and from/to), `GET /org/export` (GDPR),
  `DELETE /org` (erasure → returns a signed deletion attestation).
- `GET /users`, `POST /users {email, name, role[, password]}` (email invite if no
  password), `PATCH /users/{id}`, `DELETE /users/{id}`, `PATCH /users/me {name}`.
- `GET /roles/permissions`, `GET /roles`, `PUT /roles {name, permissions}`,
  `DELETE /roles/{name}`.
- `GET /workspaces`, `/projects`, `/projects/{id}/environments` (+ POST/DELETE).

## Automation
- `GET/POST/DELETE /triggers` — run a tool when a provider webhook fires.
- `GET/POST/DELETE /webhook-subscriptions` — get signed outbound events
  (`X-Zanii-Signature` = HMAC-SHA256). `execution.completed`, `ledger.*`,
  `whatsapp.message.received` and `whatsapp.message.status` events.

## Observability
- `GET /executions[?action=&status=&limit=&offset=]` — execution history; each row
  has `receipt_hash` + `proof_url`.
- `GET /audit[?action=&limit=&offset=]` · `GET /audit/export` (CSV).
- `GET /org/receipts/bundle` — the org's proof-of-action audit bundle.
- `GET /org/compliance-report[?format=json|markdown]` — offline-verified report.

## Errors
`{detail}` with `400` (bad request/validation, **and failed provider calls**), `401`
(auth), `403` (scope/role/suspended), `404`, `409` (conflict), `410` (expired approval),
`429` (rate limit / quota), `502/503` (upstream/feature). Rate limits are per-tenant;
login is stricter.

**A failed tool execution is a `400` whose `detail` is the provider's real message**,
shaped `provider <status>: <message>` — e.g. `provider 404: Requested entity was not
found.` (Google's own text) or `provider request timed out`. It is never an empty
string. Parse and surface it: it is the authoritative reason the action did not run.

**Two kinds of `429`; read `detail`.** `Rate limit exceeded` is per minute: back off and retry.
`Monthly execution quota of N exceeded` lasts until the month rolls over (UTC) or an admin
raises it: do not retry. Only **successful** executions count towards the quota.
Over MCP the quota error arrives as `isError:true`, not an HTTP 429.

**`circuit open`** means this connection had 5 outage-type failures in a row (timeouts or `5xx`).
A trial call is let through after 30s. It is per connection; provider `4xx` never triggers it.
