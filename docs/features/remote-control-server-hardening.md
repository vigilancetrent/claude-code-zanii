# Remote Control Server hardening

A set of fixes to the self-hosted Remote Control Server (`packages/remote-control-server/`). They are always on. Four environment variables tune them.

## What changed

- **Bridge WebSocket no longer drops a live client.** The inactivity timer read a value captured when the socket opened, so every bridge socket was closed as "client inactive" after about 60 to 80 seconds. The timer now reads the time of the last message. A client that sends nothing for three keepalive intervals is still closed.
- **A second socket for a session replaces the first cleanly.** The replaced socket is closed with code 4000 and the reason "replaced by a newer connection". A close event only cleans up its own connection, so the close of an old socket no longer unsubscribes the live one. Sockets are matched by the underlying socket, because the framework hands each event a new wrapper object.
- **Environments follow the same ownership rule as sessions.** `GET /web/environments` lists only environments the caller owns. Environments with no owner are listed, and usable in `POST /web/sessions`, only with a valid API key. A session request for any other environment gets 403.
- **Request limits.** Bodies are limited to 1 MB on `/web/*` and 10 MB on the bridge routes, with a 413 answer. `/web/*` allows 300 requests per minute per caller address, with a 429 answer. Bad JSON gets 400. Web routes check field types and lengths. An unexpected error gets a 500 in the standard error shape, with no internals.
- **Closed sessions are removed.** A session that has been archived or inactive for 24 hours is deleted with its owners, events and work items. Environments that stayed deregistered or disconnected for that long, and have no sessions, are deleted too. Event buses with no session are dropped in the same sweep.
- **Message content is not logged.** The log holds the event type and the size. Set `RCS_LOG_MESSAGE_CONTENT=1` to log the first 300 characters of each message while debugging.
- **The web ID moved out of most URLs.** The page sends its ID in the `X-UUID` header on every `fetch` call. The request log no longer prints query strings.

## Switches

| Variable | Default | Meaning |
| --- | --- | --- |
| `RCS_WEB_RATE_LIMIT_PER_MINUTE` | `300` | Requests per minute for one caller address on `/web/*`. `0` switches the limit off |
| `RCS_TRUST_PROXY` | unset | `1` reads the caller address from `X-Forwarded-For`. Use only behind a reverse proxy you control |
| `RCS_CLOSED_SESSION_RETENTION` | `86400` | Seconds a closed session is kept before removal |
| `RCS_LOG_MESSAGE_CONTENT` | unset | `1` logs message content |

## What is left

- The event stream still carries the ID in the URL (`/web/sessions/<id>/events?uuid=...`), because the browser `EventSource` cannot set headers. A reverse proxy in front of the server will still record that URL in its access log.
- The identity dialog still builds a link and QR code that hold the ID.
- The ID is still a value the browser invents. A server-issued secret or a one-time pairing code would replace it. That is a larger change and was not made here.
- The rate limit covers `/web/*` only. The bridge routes need an API key and are not rate limited.
- Without `RCS_TRUST_PROXY=1`, all callers behind one reverse proxy share one rate limit, because the server sees only the proxy address.
- All state is still in memory and is lost on restart.
- If two live bridge clients connect for the same session, each reconnect closes the other. The code 4000 is not one the client treats as final.

## Where the code lives

| Part | File |
| --- | --- |
| Limits as named constants | `packages/remote-control-server/src/limits.ts` |
| Body limit, rate limit, error handler | `packages/remote-control-server/src/http/guards.ts` |
| JSON body checks | `packages/remote-control-server/src/http/json-body.ts` |
| WebSocket timer and replacement | `packages/remote-control-server/src/transport/ws-handler.ts` |
| Environment ownership | `packages/remote-control-server/src/services/environment.ts`, `src/routes/web/environments.ts`, `src/routes/web/sessions.ts` |
| Removal of closed sessions | `packages/remote-control-server/src/services/session.ts`, `src/services/disconnect-monitor.ts`, `src/store.ts` |
| Log content switch, query string removal | `packages/remote-control-server/src/logger.ts`, `src/index.ts` |
| Web client header | `packages/remote-control-server/web/src/api/client.ts`, `web/src/lib/rcs-transport.ts` |
| Tests | `packages/remote-control-server/src/__tests__/hardening.test.ts` |
