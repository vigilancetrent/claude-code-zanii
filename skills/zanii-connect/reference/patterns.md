# Zanii Connect — patterns & gotchas (what agents get wrong)

## Common mistakes to avoid
- **Calling a tool without a `connection_id`.** Every action runs against one linked
  account. Discover it first (`GET /connect/connections` / MCP `resources/list`),
  then pass its `id`. Guessing or omitting it fails.
- **Treating a `pending` write as done.** `requires_confirmation` actions return an
  `approval_url` / `pending_approval` and DO NOT execute. Surface the link to a
  human; the action runs only after `POST /tools/approval` (or the page click).
  Don't loop-retry — that just makes more pending approvals.
- **Assuming a fresh read after a write.** Reads can be cached briefly; a write to
  the same connection invalidates that cache automatically. Don't cache yourself.
- **Over-broad API keys.** Scope keys to `provider.*` or exact actions. `*` = full
  access; hand an agent the least it needs. The endpoint enforces scope per call.
- **Retrying sends without idempotency.** Pass an `Idempotency-Key` so a network
  retry doesn't send twice.
- **Reading tokens.** You never see provider tokens — only a `connection_id`. The
  vault stores/refreshes them encrypted, per tenant.
- **Guessing why a write failed.** Read the error's `detail`: it carries the
  provider's real message (`provider 404: Requested entity was not found.`), never
  `""`. Text such as apostrophes or URLs in a description does NOT break a call —
  JSON handles them; the real cause is whatever `detail` says.

- **Polling a dead connection.** A persistent `provider 400: ... refresh the access token` needs
  a human to reconnect. Stop the poller and tell the user.
- **Trusting `needs_reauth` or `status` alone.** Both can be wrong (see `api.md`). Do a cheap read.
- **Sending free-form WhatsApp blindly.** Check `whatsapp.getConversationWindow` first (digits
  only, no `+`); if closed, use `whatsapp.sendTemplate`.

## Connecting an account (OAuth)
`POST /connect {provider, redirect_url}` → open the returned `url` in a **popup**
(not a full-page redirect: the provider callback page is built to close a popup and
message the opener). After consent the connection is created; poll
`GET /connect/connections` until it appears, then use its `id`. `redirect_url` is
where the user lands afterward.

Google may show "Google hasn't verified this app"; warn the user beforehand.
WhatsApp does not use this flow: see Embedded Signup in `api.md`.

## Self-serve agent onboarding (no human loop)
1. As a user/admin: `POST /auth/keys {name:"agent-x", scopes:["gmail.*","calendar.*"]}`
   → save the `nsk_...` key.
2. Point the agent's MCP client at `/api/v1/mcp` with `X-API-Key`.
3. The agent discovers connections (`resources/list`) and actions (`tools/list`),
   then calls tools — constrained to its scopes.

## Signing in with Zanii ID (SSO)
Users can skip a vault password: the login page's "Continue with Zanii ID" goes to
`GET /auth/zanii/login` **on the vault domain** (the OAuth state cookie must live where
the callback lands), through `ids.zanii.agency`, back to `/auth/zanii/callback`, and the
vault mints its normal JWT. A first sign-in provisions a user, linking to an existing
account only on a *verified* matching email. An agent holding a Zanii ID access token
minted for the vault resource (`aud = https://vault.zanii.agency/mcp`) can present it as
a Bearer on REST/MCP — no `nsk_` key needed — acting as that user.

## Provider naming
The tool prefix ≠ always the connect provider key: Gmail actions are `gmail.*` but
connect with provider `gmail`; Calendar actions `calendar.*` connect `google-calendar`;
Contacts actions `people.*` connect `google-people`; Drive `drive.*` → `google-drive`;
Sheets `sheets.*` → `google-sheets`. List providers with `GET /registry/providers`.

## Scope semantics (API keys)
`scope_allows(scopes, action)`: `*` covers all; `gmail.*` covers `gmail.sendEmail`
and any `gmail.<x>`; otherwise exact `provider.action`. A JWT (user session) is
unrestricted by key scope (still bound by RBAC + tenant).

## Proof-of-action (trust)
Every execution is recorded and (when the ledger is enabled) emits a signed,
hash-chained **receipt** — surfaced as `receipt_hash` + `proof_url` on each
execution and aggregated in `GET /org/receipts/bundle` / `/org/compliance-report`.
Use these to prove to a user/auditor what the agent actually did. Only a hash of the
payload is on the ledger; the data stays in the vault.

## Talking points (accurate)
- One OAuth per app; tokens auto-refreshed; adding a provider = config, not new code.
- Human approval gate on every sensitive/destructive action.
- Per-tenant isolation, scoped keys, RBAC, quotas, rate limits, full audit trail.
- Don't claim SOC 2 / certifications that aren't held.
