import { afterAll, describe, expect, mock, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  batchSealId,
  certId,
  didOf,
  receiptId,
  verifyIdentity,
  verifyV1Link,
} from '@zanii/core/v2'
import { generateKeypair } from '@zanii/sdk'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tempHome = mkdtempSync(join(tmpdir(), 'zanii-test-'))

// Mirrors hardwareFingerprint(): sha256(raw)[:12]
const expectedFp = createHash('sha256')
  .update('deadbeefcafe1234')
  .digest('hex')
  .slice(0, 12)
const realEnvUtils = { ...(await import('src/utils/envUtils.js')) }
mock.module('src/utils/envUtils.js', () => ({
  ...realEnvUtils,
  getClaudeConfigHomeDir: () => tempHome,
}))

const oldOwner = generateKeypair()
const oldAgent = generateKeypair()
writeFileSync(
  join(tempHome, 'zanii-agent.json'),
  JSON.stringify({
    ownerDid: oldOwner.did,
    ownerPrivateKeyHex: Buffer.from(oldOwner.privateKey).toString('hex'),
    agentDid: oldAgent.did,
    agentPrivateKeyHex: Buffer.from(oldAgent.privateKey).toString('hex'),
  }),
)

interface FetchRecord {
  url: string
  method: string
  auth?: string
  body?: string
}

const fetchCalls: FetchRecord[] = []
const acceptedReceipts: { action: string; target: string; ts: string }[] = []
let rejectNextBatch = false

// bun runs every test file in one process, so put the real fetch back when
// this file is done. Left in place, this stub answers other files' requests.
const realFetch = globalThis.fetch
afterAll(async () => {
  // Send what is still queued while the stub is in place, then switch the
  // feature off, so nothing from this file reaches the real network later.
  await zaniiStartupProof().catch(() => undefined)
  delete process.env.ZANII_PROOF
  _resetZaniiForTesting()
  globalThis.fetch = realFetch
  rmSync(tempHome, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100,
  })
})

globalThis.fetch = (async (
  input: string | URL | Request,
  init?: RequestInit,
) => {
  const url = String(input)
  const method = init?.method ?? 'GET'
  const headers = new Headers(init?.headers)
  const rec: FetchRecord = {
    url,
    method,
    auth: headers.get('authorization') ?? undefined,
    body: typeof init?.body === 'string' ? init.body : undefined,
  }
  fetchCalls.push(rec)
  if (url.endsWith('/v2/checkpoint')) {
    return Response.json({ size: 42, root: 'sha384:abcdef1234567890' })
  }
  if (url.includes('/v2/head/')) {
    return Response.json({ head: null, seq: 0 })
  }
  if (url.endsWith('/v2/identities')) {
    const { identity } = JSON.parse(rec.body!)
    return Response.json({ status: 'accepted', did: didOf(identity) })
  }
  if (url.endsWith('/v2/delegations')) {
    const { delegation, cert } = JSON.parse(rec.body!)
    return Response.json({
      status: 'accepted',
      id: certId(delegation ?? cert),
    })
  }
  if (url.endsWith('/v2/receipts')) {
    const { receipts, seal } = JSON.parse(rec.body!)
    if (rejectNextBatch) {
      rejectNextBatch = false
      return Response.json(
        {
          results: receipts.map(() => ({
            status: 'rejected',
            error: 'chain: prev does not match',
          })),
          seal: { status: 'rejected' },
        },
        { status: 422 },
      )
    }
    acceptedReceipts.push(...receipts)
    return Response.json({
      results: receipts.map((receipt: unknown) => ({
        status: 'accepted',
        id: receiptId(receipt),
        index: 43,
      })),
      seal: { status: 'accepted', id: batchSealId(seal) },
    })
  }
  if (url.includes('/v1/account/signup')) {
    return Response.json({ org_id: 7, admin_key: 'zk_admin_test' })
  }
  if (url.includes('/v1/account/keys')) {
    return Response.json({ api_key: 'zk_live_test' })
  }
  return new Response('not found', { status: 404 })
}) as unknown as typeof fetch

const {
  _resetZaniiForTesting,
  ensureZaniiAccount,
  isZaniiEnabled,
  zaniiRecordAgentRun,
  zaniiRecordToolCall,
  zaniiRecordWorkerTask,
  zaniiStartupProof,
} = await import('../zaniiAgent.js')

async function waitFor(done: () => boolean): Promise<void> {
  for (let i = 0; i < 180 && !done(); i++) await Bun.sleep(100)
  expect(done()).toBe(true)
}

const { saveUnsent, takeUnsent } = await import('../zaniiUnsent.js')

describe('zaniiAgent', () => {
  test('enabled via ZANII_PROOF=1 env (runtime toggle)', () => {
    process.env.ZANII_PROOF = '1'
    expect(isZaniiEnabled()).toBe(true)
  })

  test('disabled via ZANII_PROOF=0 env', () => {
    process.env.ZANII_PROOF = '0'
    expect(isZaniiEnabled()).toBe(false)
    delete process.env.ZANII_PROOF
  })

  test('auto-provisions an org + ingest key from the hardware fingerprint', async () => {
    _resetZaniiForTesting()
    process.env.ZANII_PROOF = '1'
    delete process.env.ZANII_API_KEY
    process.env.ZANII_TEST_FINGERPRINT = 'deadbeefcafe1234'
    try {
      const account = await ensureZaniiAccount()
      expect(account).not.toBeNull()
      expect(account!.org_id).toBe(7)
      expect(account!.api_key).toBe('zk_live_test')
      expect(account!.hw_name).toBe(`zaniicode-${expectedFp}`)

      const signupCall = fetchCalls.find(c =>
        c.url.includes('/v1/account/signup'),
      )
      expect(signupCall?.body).toContain(`zaniicode-${expectedFp}`)
      const keyCall = fetchCalls.find(c => c.url.includes('/v1/account/keys'))
      expect(keyCall?.auth).toBe('Bearer zk_admin_test')

      // Persisted to the config home (mode 600 file)
      const stored = JSON.parse(
        readFileSync(join(tempHome, 'zanii-account.json'), 'utf-8'),
      )
      expect(stored.admin_key).toBe('zk_admin_test')
    } finally {
      delete process.env.ZANII_TEST_FINGERPRINT
    }
  })

  test('existing account short-circuits without another signup', async () => {
    const signupsBefore = fetchCalls.filter(c =>
      c.url.includes('/v1/account/signup'),
    ).length
    const account = await ensureZaniiAccount()
    expect(account?.api_key).toBe('zk_live_test')
    const signupsAfter = fetchCalls.filter(c =>
      c.url.includes('/v1/account/signup'),
    ).length
    expect(signupsAfter).toBe(signupsBefore)
  })

  test('a tool call is recorded with a post-quantum identity linked to the old one', async () => {
    zaniiRecordToolCall('Bash', false)
    await waitFor(() => fetchCalls.some(c => c.url.includes('/v2/head/')))
    const stored = JSON.parse(
      readFileSync(join(tempHome, 'zanii-agent-v2.json'), 'utf-8'),
    )
    const { identity } = stored.agent
    expect(didOf(identity)).toStartWith('did:zanii:')
    expect(identity.succeeds).toBe(oldAgent.did)
    expect(stored.owner.identity.succeeds).toBe(oldOwner.did)
    expect(verifyIdentity(identity).ok && verifyV1Link(identity)).toBe(true)
    expect(verifyV1Link(stored.owner.identity)).toBe(true)
    expect(stored.certificate.scopes).toEqual(['cli.*'])
    expect(stored.registeredWith).toBe('https://ledger.zanii.agency')
  })

  test('startup shows the ledger and records the session', async () => {
    const status = await zaniiStartupProof()
    expect(status).toEqual({ kind: 'live', size: 42, root: 'abcdef12' })
  })

  test('receipts refused because another window wrote first are recorded again', async () => {
    rejectNextBatch = true
    await waitFor(() => acceptedReceipts.length === 2)
    expect(rejectNextBatch).toBe(false)
    expect(acceptedReceipts.map(receipt => receipt.target).sort()).toEqual([
      'cli.session',
      'cli.tool.Bash',
    ])
    const last = JSON.parse(
      readFileSync(join(tempHome, 'zanii-last-receipt.json'), 'utf-8'),
    )
    expect(last.id).toStartWith('sha384:')
    expect(fetchCalls.some(c => c.url.includes('/v1/receipts'))).toBe(false)
    expect(
      fetchCalls.filter(c => c.url.endsWith('/v2/identities')).length,
    ).toBe(2)
  }, 20_000)

  test('agent runs, agent labels and worker tasks are recorded', async () => {
    zaniiRecordAgentRun('agent_start', 'Explore')
    zaniiRecordToolCall('Grep', false, 'Explore')
    zaniiRecordAgentRun('agent_finish', 'Explore')
    zaniiRecordWorkerTask('17', 'handed_in')
    const recorded = () =>
      acceptedReceipts.map(receipt => `${receipt.action} ${receipt.target}`)
    await waitFor(() => recorded().includes('task_handed_in cli.worker.task'))
    expect(recorded()).toEqual(
      expect.arrayContaining([
        'agent_start cli.agent.Explore',
        'tool_call cli.agent.Explore.tool.Grep',
        'agent_finish cli.agent.Explore',
      ]),
    )
  }, 20_000)

  test('receipts that could not be sent are kept for the next session', () => {
    const fields = { target: 'cli.tool.Read', payload: { ok: true } }
    saveUnsent([{ fields, id: 'sha384:1' }])
    saveUnsent([{ fields }])
    expect(takeUnsent()).toEqual([{ fields, id: 'sha384:1' }, { fields }])
    expect(takeUnsent()).toEqual([])
  })
})
