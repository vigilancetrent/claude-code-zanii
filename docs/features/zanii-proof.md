# Zanii Proof of Action

Claude Code Zanii (CCZ) can record every tool call as a signed receipt in a public transparency log, so that "what did the agent actually do" has a cryptographic answer instead of a verbal one. The implementation is built on [Zanii](https://ledger.zanii.agency) — an append-only Merkle log with on-chain anchoring, verifiable entirely offline.

## What gets recorded

| Event | Receipt | Payload hash covers |
|---|---|---|
| Session start and end, interactive and headless (`ccz -p`) | `session_start` / `session_end` | CCZ version, mode |
| Each tool run (target `cli.tool.<name>`, or `cli.agent.<type>.tool.<name>` for a sub-agent) | `tool_call` / `tool_error` | success flag |
| Sub-agent run (target `cli.agent.<type>`) | `agent_start` / `agent_finish` / `agent_stopped` | agent type |
| Worker order (target `cli.worker.task`) | `task_received`, `task_handed_in`, `task_failed` and other outcomes | order number |

Receipts contain **only hashes**. File contents, commands, and file paths never leave your machine — the ledger physically cannot leak them because it never receives them.

## First launch: zero-config provisioning

There is no account form. On first launch CCZ:

1. Derives a hardware fingerprint — SMBIOS product UUID (set at manufacture, survives OS reinstalls), falling back to `/etc/machine-id` or NIC MACs
2. Signs up an org named `zaniicode-<fingerprint>` via `POST /v1/account/signup`
3. Issues a `zk_live_` ingest key against the admin key
4. Generates a post-quantum agent identity (`did:zanii`, ML-DSA-87 and SLH-DSA keys) plus an owner-signed delegation certificate scoped to `cli.*`, and publishes both. An identity from an older CCZ is linked to the new one, so its history stays with the same agent
5. Stores everything under `~/.zaniicode/`:

```
~/.zaniicode/
├── zanii-account.json   # org id, admin key, zk_live_ ingest key  (mode 600)
├── zanii-agent-v2.json  # agent keys + delegation certificate    (mode 600)
├── zanii-agent.json     # version 1 keys, only if CCZ was used before 2.14.30
├── zanii-unsent.jsonl   # receipts that wait for the next session, if any
└── …                    # sessions, settings, cache — same layout as ~/.claude elsewhere
```

The API has no email/password login; the admin key plays that role and lives in the account file. If you wipe `~/.zaniicode/`, the next launch provisions a fresh suffixed org automatically.

## Startup banner

```
zanii ✓ proof verified · log #6156 · root 54874cc8
```

On every launch CCZ records a `session_start` receipt and verifies the one from the previous session on this machine: identity, signature, delegation, scope, batch seal, inclusion and signed checkpoint. The new receipt cannot be checked at once, because the log signs a checkpoint about once a minute. If there is no earlier receipt, it shows a public status line (`zanii ledger live · N records · root …`). If the network is down the line is not shown. Startup is never blocked by ledger state.

Receipts are sent in batches every 5 seconds and when CCZ closes. A receipt that is refused because another window wrote first is recorded again. What cannot be sent before CCZ closes is kept and sent in the next session, after checking that the log does not have it already.

## Auditing

Everything reads are public:

- **One action**: open `/verify/<hash>` on the ledger for a human-readable proof page with QR
- **Full history**: `GET /v2/export/<agent DID>` returns a complete audit bundle; `verifyBundleV2()` checks it offline
- **Live view**: [ledger.zanii.agency/dashboard](https://ledger.zanii.agency/dashboard) streams receipts as they land
- **This machine's agent DID**: printed in the banner area / stored in `~/.zaniicode/zanii-agent-v2.json`, and shown by `/memory-audit`

Verification needs only the public protocol — see [`@zanii/core`](https://www.npmjs.com/package/@zanii/core) (`@zanii/core/v2`). No trust in the server is required at any step.

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `ZANII_PROOF` | on | `0` disables all ledger activity |
| `ZANII_API_KEY` | auto-provisioned | use your own ingest key instead |
| `ZANII_SERVER_URL` | `https://ledger.zanii.agency` | self-hosted or alternative log; it must serve version 2 |

Build-time flag: `ZANII_PROOF` in [`scripts/defines.ts`](../../scripts/defines.ts).

## Implementation map

| Concern | Location |
|---|---|
| Provisioning, receipts | [`src/utils/zaniiAgent.ts`](../../src/utils/zaniiAgent.ts) |
| Post-quantum identity | [`src/utils/zaniiIdentity.ts`](../../src/utils/zaniiIdentity.ts) |
| Receipts kept for the next session | [`src/utils/zaniiUnsent.ts`](../../src/utils/zaniiUnsent.ts) |
| Banner line | [`src/components/LogoV2/ZaniiLine.tsx`](../../src/components/LogoV2/ZaniiLine.tsx) |
| Tool-call hook (single canonical site) | [`src/services/tools/toolExecution.ts`](../../src/services/tools/toolExecution.ts) |
| Protocol skill for agents | [`skills/zanii/SKILL.md`](../../skills/zanii/SKILL.md) |

## Threat model notes

Honest limits worth knowing:

- The ledger proves *that* actions happened and under whose key — not that their content was benign
- Whoever controls `~/.zaniicode/zanii-account.json` controls writes for this machine; treat the file like a password vault entry (it is created mode 600)
- Anchoring to the chain happens periodically server-side; very recent receipts are Merkle-verified but not yet anchored
