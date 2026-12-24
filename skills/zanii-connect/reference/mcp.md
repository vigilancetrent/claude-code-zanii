# Zanii Connect — MCP integration

A single stateless JSON-RPC 2.0 endpoint exposes every registry action as an MCP
tool and every user connection as an MCP resource. Any MCP client works.

- **Endpoint:** `POST https://vault.zanii.agency/api/v1/mcp`
- **Auth header:** `X-API-Key: nsk_...` (agent), `Authorization: Bearer <jwt>` (user), or
  `Authorization: Bearer <Zanii ID access token>` minted for
  `aud = https://vault.zanii.agency/mcp` (an agent acting as a user).
- **Transport:** POST JSON-RPC, plain JSON responses. Stateless — no session id,
  `GET` returns 405. Notifications (no `id`) get a 202.

## Methods

### initialize
Returns protocol version + capabilities:
```json
{"jsonrpc":"2.0","id":1,"result":{
  "protocolVersion":"2025-03-26",
  "capabilities":{"tools":{},"resources":{}},
  "serverInfo":{"name":"Zanii Connect","version":"..."}}}
```

### tools/list
Every action, each with `connection_id` injected as a **required** input:
```json
{"result":{"tools":[
  {"name":"gmail.sendEmail","description":"Send an email via Gmail",
   "inputSchema":{"type":"object",
     "properties":{"to":{...},"subject":{...},"body":{...},"connection_id":{...}},
     "required":["to","subject","body","connection_id"]}}, ...]}}
```

### tools/call
```json
{"method":"tools/call","params":{"name":"calendar.createEvent",
  "arguments":{"connection_id":"<id>","summary":"Sync","start_time":"2026-07-10T15:00:00",
               "end_time":"2026-07-10T15:30:00"}}}
```
- Read/allowed → content is the JSON result, `isError:false`.
- **Confirmation-required write** → content is
  `{"status":"pending_approval","approval_id":...,"approval_url":...,"message":"Share
  the approval_url with the user so they can confirm."}`. The action has NOT run.
  Surface the `approval_url`.
- Out-of-scope key / unknown tool / provider error → `isError:true` with a message.

### resources/list  (discover the user's connections)
```json
{"result":{"resources":[
  {"uri":"zanii://connection/<id>","name":"gmail (user@x.com)",
   "description":"gmail connection (connected) — pass connection_id=<id> to tools/call",
   "mimeType":"application/json"}, ...]}}
```

### resources/read
`{"params":{"uri":"zanii://connection/<id>"}}` → contents text is
`{"connection_id","provider","status","account_email","scopes","is_shared"}`.
This is how an agent turns "the user's Gmail" into the `connection_id` a tool needs.

## Agent flow over MCP
`initialize` → `resources/list` (which accounts exist) → `tools/list` (what actions)
→ `tools/call` with the chosen action + the connection_id from a resource. If the
call returns `pending_approval`, hand the `approval_url` to the human.

## Client config (Claude Desktop / Cursor style)
```json
{"mcpServers":{"zanii-connect":{
  "url":"https://vault.zanii.agency/api/v1/mcp",
  "headers":{"X-API-Key":"nsk_..."}}}}
```
Scope the key (`POST /auth/keys {name, scopes:["gmail.*","calendar.*"]}`) so the
agent can only invoke what you granted — the endpoint enforces it on every call.
