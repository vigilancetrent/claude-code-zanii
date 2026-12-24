# Zanii Connect — SDKs

Same surface in both languages. Default base URL is the production vault; override
with `base_url` / `baseUrl`.

## Python — `pip install zanii-connect`
```python
from zanii_connect import ZaniiClient, AsyncZaniiClient, ZaniiError

nc = ZaniiClient(api_key="nsk_...")                # agent
nc = ZaniiClient(email="you@org.com", password="") # user session (stores JWT)
nc = ZaniiClient(token="...")                      # bearer: vault JWT or a Zanii ID access token (aud = vault)

nc.me(); nc.usage()
nc.connections()                                    # {"connections":[{id, provider, ...}]}
nc.tools(provider="gmail"); nc.tool("gmail.search")

res = nc.execute("gmail.search", connection_id=cid, parameters={"query":"invoice"})
res = nc.execute("gmail.sendEmail", connection_id=cid,
                 parameters={"to":"a@b.co","subject":"Hi","body":"..."},
                 idempotency_key="unique-123")
if res.get("requires_approval"):
    print(res["approval_url"])                      # human confirms; or:
    nc.approve(res["approval_id"], approved=True)

job = nc.execute_async("browser.run", cid, {...}); nc.wait_for_job(job["job_id"])
nc.approvals(); nc.executions(limit=50); nc.audit(); nc.audit_export_csv()
nc.receipts_bundle(); nc.compliance_report(format="markdown")   # proof-of-action

# admin / account
nc.create_api_key("agent-1", scopes=["gmail.*","calendar.*"])
nc.invite_user("t@x.com","Tee"); nc.upsert_role("analyst", ["tools:read","logs:read"])
nc.secrets(); nc.set_secret("STRIPE_KEY","..."); nc.set_connection_shared(cid, True)
```
`AsyncZaniiClient` mirrors it; `await nc.login(email, pw)` then `await nc.tools()`.
Errors raise `ZaniiError(status_code, detail)` — `detail` is the provider's real
message (`provider 404: Requested entity was not found.`), never empty. Retries on
429/5xx with backoff. If `detail` says the monthly quota is exceeded, stop: retrying cannot help.

## TypeScript — `npm install zanii-connect`
Zero deps (native fetch, Node 18+/browser/edge). One async `ZaniiClient`.
```ts
import { ZaniiClient, ZaniiError } from "zanii-connect";

const nc = new ZaniiClient({ apiKey: "nsk_..." });
// or: const nc = new ZaniiClient(); await nc.login("you@org.com","pw");
// or: new ZaniiClient({ token: "..." })  — bearer: vault JWT or a Zanii ID access token (aud = vault)

const cid = (await nc.connections()).connections[0].id;
const res = await nc.execute("gmail.sendEmail", cid,
  { to:"a@b.co", subject:"Hi", body:"..." }, { idempotencyKey:"unique-123" });
if (res.requires_approval) console.log(res.approval_url);

await nc.executeAsync("browser.run", cid, {...}); await nc.waitForJob(id);
await nc.receiptsBundle(); await nc.complianceReport("markdown");
await nc.createApiKey("agent-1", ["gmail.*"]);
```
Methods are camelCase (`connectionsHealth`, `deleteConnection`, `auditExportCsv`,
`updateOrg`, `createTrigger`, `webhookSubscriptions`, ...). `ZaniiError` has
`.statusCode` / `.detail`; `JobTimeout` on poll deadline.

## When to use what
- **Agent that speaks MCP** → don't use the SDK; point it at `/api/v1/mcp` (see mcp.md).
- **App/backend calling actions** → the SDK.
- **One-off / other language** → raw REST (api.md).
