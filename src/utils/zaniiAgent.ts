import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces, platform } from 'node:os'
import { join } from 'node:path'
import { feature } from 'bun:bundle'
import type { RecordFieldsV2, ZaniiAgentV2 } from '@zanii/sdk/v2'
import { registerCleanup } from './cleanupRegistry.js'
import { logForDebugging } from './debug.js'
import { sleep } from './sleep.js'
import { isConductorRun } from '../conductor/runState.js'
import { getClaudeConfigHomeDir, isEnvTruthy } from './envUtils.js'
import { saveUnsent, takeUnsent, type UnsentRecord } from './zaniiUnsent.js'
import {
  loadOrCreateIdentity,
  markRegistered,
  signersOf,
  type StoredIdentity,
} from './zaniiIdentity.js'

const DEFAULT_SERVER = 'https://ledger.zanii.agency'
const FETCH_TIMEOUT_MS = 5000
const FLUSH_INTERVAL_MS = 5000
const RECORD_AGAIN_MS = 1000
const MAX_RESEND_WAIT_MS = 150
const EXIT_BUDGET_MS = 1500
const MAX_RECORD_ATTEMPTS = 8
const RECONNECT_AFTER_MS = 60_000

export type ZaniiStartupStatus =
  | { kind: 'off' }
  | { kind: 'live'; size: number; root: string }
  | { kind: 'verified'; size: number; root: string }

export function isZaniiEnabled(): boolean {
  if (isConductorRun() || isEnvTruthy(process.env.CCZ_CONDUCTOR)) return false
  if (process.env.ZANII_PROOF === '0') return false
  if (feature('ZANII_PROOF')) return true
  return process.env.ZANII_PROOF === '1'
}

function zaniiServerUrl(): string {
  return process.env.ZANII_SERVER_URL ?? DEFAULT_SERVER
}

let cachedAccount: StoredAccount | null | undefined
let cachedFingerprint: string | null | undefined

/** Test hook: clears all module-level caches. */
export function _resetZaniiForTesting(): void {
  cachedAccount = undefined
  cachedFingerprint = undefined
  unsentRecords.clear()
  agentConnection = undefined
  startedSession = undefined
}

let agentConnection: { agent: Promise<ZaniiAgentV2>; at: number } | undefined

async function registerIdentity(
  agent: ZaniiAgentV2,
  stored: StoredIdentity,
  server: string,
  apiKey: string,
): Promise<void> {
  if (stored.registeredWith === server) return
  await postJson(
    `${server}/v2/identities`,
    { identity: stored.owner.identity },
    apiKey,
  )
  await agent.register()
  await agent.publishDelegation(stored.certificate)
  markRegistered(stored, server)
}

async function connectAgent(apiKey: string): Promise<ZaniiAgentV2> {
  const server = zaniiServerUrl()
  const [{ certId }, { ZaniiAgentV2 }, stored] = await Promise.all([
    import('@zanii/core/v2'),
    import('@zanii/sdk/v2'),
    loadOrCreateIdentity(),
  ])
  const agent = new ZaniiAgentV2({
    serverUrl: server,
    apiKey,
    identity: stored.agent.identity,
    ...(await signersOf(stored.agent)),
    delegation: [certId(stored.certificate)],
    flushMs: FLUSH_INTERVAL_MS,
    onDelivered: ({ id, status, reason }) => {
      const pending = pendingRecords.get(id)
      pendingRecords.delete(id)
      if (!pending) return
      if (status === 'rejected') return recordAgain(pending, reason)
      unsentRecords.delete(pending)
      pending.onAccepted?.(id)
    },
  })
  await registerIdentity(agent, stored, server, apiKey)
  void sendSavedRecords(server)
  return agent
}

async function getAgent(): Promise<ZaniiAgentV2 | null> {
  const apiKey = resolveApiKey()
  if (!apiKey) return null
  const connection = agentConnection ?? {
    agent: connectAgent(apiKey),
    at: Date.now(),
  }
  agentConnection = connection
  try {
    return await connection.agent
  } catch (error) {
    logForDebugging(`[zanii] ledger is not available: ${String(error)}`)
    if (Date.now() - connection.at > RECONNECT_AFTER_MS)
      agentConnection = undefined
    return null
  }
}

type PendingRecord = UnsentRecord & {
  attempt: number
  onAccepted?: (id: string) => void
}

const pendingRecords = new Map<string, PendingRecord>()
const unsentRecords = new Set<PendingRecord>()
let finishesAtExit = false

function queueRecord(pending: PendingRecord): void {
  unsentRecords.add(pending)
  if (!finishesAtExit) registerCleanup(finishRecording)
  finishesAtExit = true
  sendRecord(pending).catch(logRecordFailure)
}

async function sendRecord(pending: PendingRecord): Promise<void> {
  const agent = await getAgent()
  if (!agent) return
  const { id } = await agent.record(pending.fields)
  pending.id = id
  pendingRecords.set(id, pending)
}

function recordInBackground(
  fields: RecordFieldsV2,
  onAccepted?: (id: string) => void,
): void {
  const ts = new Date().toISOString()
  queueRecord({ fields: { ts, ...fields }, attempt: 1, onAccepted })
}

const refusedRecords: PendingRecord[] = []
let resendTimer: ReturnType<typeof setTimeout> | undefined

function recordAgain(pending: PendingRecord, reason?: string): void {
  if (pending.attempt >= MAX_RECORD_ATTEMPTS) {
    logForDebugging(`[zanii] receipt was refused: ${reason}`)
    unsentRecords.delete(pending)
    return
  }
  pending.attempt++
  refusedRecords.push(pending)
  resendTimer ??= setTimeout(() => {
    sendRefusedRecords().catch(logRecordFailure)
  }, RECORD_AGAIN_MS)
  resendTimer.unref?.()
}

async function sendRefusedRecords(): Promise<void> {
  clearTimeout(resendTimer)
  resendTimer = undefined
  await Promise.all(refusedRecords.splice(0).map(sendRecord))
}

async function isOnLedger(server: string, id?: string): Promise<boolean> {
  if (!id) return false
  const response = await fetch(`${server}/v2/proof/${id}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  const isKnown = response.ok || response.status === 409
  if (!isKnown && response.status !== 404)
    throw new Error(`HTTP ${response.status}`)
  return isKnown
}

async function sendSavedRecords(server: string): Promise<void> {
  for (const saved of takeUnsent()) {
    try {
      if (!(await isOnLedger(server, saved.id)))
        queueRecord({ ...saved, attempt: 1 })
    } catch (error) {
      logRecordFailure(error)
      saveUnsent([saved])
    }
  }
}

async function sendEverything(): Promise<void> {
  const agent = await getAgent()
  if (!agent) return
  await agent.flush()
  while (refusedRecords.length) {
    await sleep(Math.random() * MAX_RESEND_WAIT_MS)
    await sendRefusedRecords()
    await agent.flush()
  }
}

type SessionMode = 'interactive' | 'headless'
let startedSession: SessionMode | undefined

async function recordSessionEnd(): Promise<void> {
  if (!startedSession) return
  const pending: PendingRecord = {
    fields: {
      ts: new Date().toISOString(),
      action: 'session_end',
      target: 'cli.session',
      payload: { mode: startedSession },
    },
    attempt: 1,
  }
  startedSession = undefined
  unsentRecords.add(pending)
  await sendRecord(pending)
}

async function finishRecording(): Promise<void> {
  await Promise.race([
    recordSessionEnd().then(sendEverything).catch(logRecordFailure),
    sleep(EXIT_BUDGET_MS),
  ])
  saveUnsent([...unsentRecords].map(({ fields, id }) => ({ fields, id })))
}

function logRecordFailure(error: unknown): void {
  logForDebugging(`[zanii] receipt was not recorded: ${String(error)}`)
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json()) as T
}

type Checkpoint = { size: number; root: string }
type LastReceipt = { id: string; server: string }

function shortRoot(root: string): string {
  return root.replace(/^sha\d+:/, '').slice(0, 8)
}

function lastReceiptPath(): string {
  return join(getClaudeConfigHomeDir(), 'zanii-last-receipt.json')
}

function readLastReceipt(server: string): string | undefined {
  try {
    const last = JSON.parse(
      readFileSync(lastReceiptPath(), 'utf8'),
    ) as LastReceipt
    return last.server === server ? last.id : undefined
  } catch {
    return undefined
  }
}

function saveLastReceipt(id: string, server: string): void {
  writeFileSync(lastReceiptPath(), JSON.stringify({ id, server }))
}

async function isReceiptVerified(
  agent: ZaniiAgentV2 | null,
  id: string | undefined,
): Promise<boolean> {
  if (!agent || !id) return false
  try {
    return (await agent.verify(id)).ok
  } catch (error) {
    logForDebugging(`[zanii] last receipt is not verified: ${String(error)}`)
    return false
  }
}

export async function zaniiStartupProof(): Promise<ZaniiStartupStatus> {
  if (!isZaniiEnabled()) return { kind: 'off' }
  const server = zaniiServerUrl()
  try {
    await ensureZaniiAccount()
    const previousReceipt = readLastReceipt(server)
    const version = typeof MACRO !== 'undefined' ? MACRO.VERSION : 'unknown'
    recordInBackground(
      {
        action: 'session_start',
        target: 'cli.session',
        payload: { version, mode: 'interactive' },
      },
      id => saveLastReceipt(id, server),
    )
    startedSession = 'interactive'
    const [checkpoint, verified] = await Promise.all([
      fetchJson<Checkpoint>(`${server}/v2/checkpoint`),
      getAgent().then(agent => isReceiptVerified(agent, previousReceipt)),
    ])
    return {
      kind: verified ? 'verified' : 'live',
      size: checkpoint.size,
      root: shortRoot(checkpoint.root),
    }
  } catch (error) {
    logForDebugging(`[zanii] startup check failed: ${String(error)}`)
    return { kind: 'off' }
  }
}

/**
 * Fire-and-forget receipt for one tool call. Hash-only payload — the tool
 * name is hashed into payload_hash and never stored in the clear on the log.
 * No-op without an API key or when offline.
 */
export function zaniiRecordToolCall(
  toolName: string,
  isError: boolean,
  agentType?: string,
): void {
  recordWhenEnabled({
    action: isError ? 'tool_error' : 'tool_call',
    target: agentType
      ? `${agentTarget(agentType)}.tool.${toolName}`
      : `cli.tool.${toolName}`,
    payload: { ok: !isError },
  })
}

function agentTarget(agentType: string): string {
  return `cli.agent.${agentType.replace(/[^\w-]/g, '_')}`
}

function recordWhenEnabled(fields: RecordFieldsV2): void {
  if (!isZaniiEnabled()) return
  if (!resolveApiKey()) return
  recordInBackground(fields)
}

export async function zaniiRecordHeadlessStart(): Promise<void> {
  if (!isZaniiEnabled() || startedSession) return
  startedSession = 'headless'
  try {
    await ensureZaniiAccount()
    const version = typeof MACRO !== 'undefined' ? MACRO.VERSION : 'unknown'
    recordWhenEnabled({
      action: 'session_start',
      target: 'cli.session',
      payload: { version, mode: 'headless' },
    })
  } catch (error) {
    logRecordFailure(error)
  }
}

export type AgentRunEvent = 'agent_start' | 'agent_finish' | 'agent_stopped'

export function zaniiRecordAgentRun(
  event: AgentRunEvent,
  agentType: string,
): void {
  recordWhenEnabled({
    action: event,
    target: agentTarget(agentType),
    payload: { agent: agentType },
  })
}

export function zaniiRecordWorkerTask(orderId: string, outcome: string): void {
  recordWhenEnabled({
    action: `task_${outcome}`,
    target: 'cli.worker.task',
    payload: { order: orderId },
  })
}

/**
 * Fire-and-forget receipt for a memory write. Hashes the content and
 * records store/key/source so memory provenance is auditable.
 * No-op without an API key or when offline.
 */
export function zaniiRecordMemoryWrite(
  store: string,
  key: string,
  content: string,
  source: 'session' | 'user' | 'agent',
): void {
  if (!isZaniiEnabled()) return
  if (!resolveApiKey()) return
  const contentHash = createHash('sha256')
    .update(content)
    .digest('hex')
    .slice(0, 16)
  recordInBackground({
    action: 'memory_write',
    target: `cli.memory.${store}.${key}`,
    payload: { contentHash, source, contentLength: content.length },
  })
}

// ── Hardware fingerprint & self-serve account provisioning ──────────────────

function runCommand(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, {
      timeout: 3000,
      encoding: 'utf-8',
      windowsHide: true,
    })
  } catch {
    return null
  }
}

function macAddressFallback(): string | null {
  const macs = Object.values(networkInterfaces())
    .flat()
    .filter(i => i && !i.internal && i.mac !== '00:00:00:00:00:00')
    .map(i => i!.mac)
    .sort()
  return macs.length > 0 ? macs.join(',') : null
}

/**
 * Stable per-machine identifier. Prefers the SMBIOS product UUID (set at
 * manufacture — survives OS reinstalls), falling back to OS machine IDs and
 * finally NIC MAC addresses.
 */
function hardwareFingerprint(): string | null {
  if (cachedFingerprint !== undefined) return cachedFingerprint
  let raw: string | null = null
  try {
    if (process.env.ZANII_TEST_FINGERPRINT) {
      raw = process.env.ZANII_TEST_FINGERPRINT
    } else if (platform() === 'win32') {
      // SMBIOS UUID first; MachineGuid only as a last resort (it rotates on reinstall)
      const wmic = runCommand('wmic', ['csproduct', 'get', 'uuid'])
      if (wmic) {
        const uuid = wmic
          .split('\n')
          .map(l => l.trim())
          .filter(l => l && l.toLowerCase() !== 'uuid')[0]
        raw = uuid ?? null
      }
      if (!raw) {
        const reg = runCommand('reg', [
          'query',
          'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
          '/v',
          'MachineGuid',
        ])
        if (reg) {
          const match = reg.match(/MachineGuid\s+REG_SZ\s+(\S+)/)
          raw = match ? match[1] : null
        }
      }
      if (!raw) raw = macAddressFallback()
    } else if (platform() === 'darwin') {
      const out = runCommand('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
      if (out) {
        const match = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)
        raw = match ? match[1] : null
      }
      if (!raw) raw = macAddressFallback()
    } else {
      for (const p of ['/sys/class/dmi/id/product_uuid', '/etc/machine-id']) {
        try {
          const v = readFileSync(p, 'utf-8').trim()
          if (v) {
            raw = v
            break
          }
        } catch {
          // try next source
        }
      }
      if (!raw) raw = macAddressFallback()
    }
    cachedFingerprint = raw
      ? createHash('sha256').update(raw).digest('hex').slice(0, 12)
      : null
    return cachedFingerprint
  } catch {
    cachedFingerprint = null
    return null
  }
}

interface StoredAccount {
  org_id: number
  admin_key: string
  api_key: string
  hw_name: string
  created_at: string
}

function accountFilePath(): string {
  return join(getClaudeConfigHomeDir(), 'zanii-account.json')
}

function loadAccount(): StoredAccount | null {
  if (cachedAccount !== undefined) return cachedAccount
  try {
    const path = accountFilePath()
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf-8')) as StoredAccount
      if (parsed.org_id && parsed.admin_key && parsed.api_key) {
        cachedAccount = parsed
        return parsed
      }
    }
  } catch {
    // corrupt file → re-provision below
  }
  cachedAccount = null
  return null
}

async function postJson<T>(
  url: string,
  body: unknown,
  bearer?: string,
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json()) as T
}

interface SignupResponse {
  org_id: number
  admin_key: string
}

interface KeyResponse {
  api_key: string
}

/**
 * Self-serve account provisioning. On first launch (or after the config home
 * is wiped) this signs up a Zanii org named after the hardware fingerprint,
 * issues a `zk_live_` ingest key, and persists both under .zaniicode/. The
 * admin key plays the role of a password — there is no email login in the API.
 * Idempotent; silent failure just defers to the next launch.
 */
export async function ensureZaniiAccount(): Promise<StoredAccount | null> {
  const existing = loadAccount()
  if (existing) return existing
  const fp = hardwareFingerprint()
  if (!fp) return null
  mkdirSync(getClaudeConfigHomeDir(), { recursive: true })
  const baseName = `zaniicode-${fp}`
  const server = zaniiServerUrl()

  let signup: SignupResponse
  try {
    signup = await postJson<SignupResponse>(`${server}/v1/account/signup`, {
      name: baseName,
    })
  } catch {
    // Name may already be registered from a previous config-home wipe —
    // fall back to a unique suffixed name so provisioning always succeeds.
    try {
      const suffix = createHash('sha256')
        .update(`${fp}:${Date.now()}`)
        .digest('hex')
        .slice(0, 6)
      signup = await postJson<SignupResponse>(`${server}/v1/account/signup`, {
        name: `${baseName}-${suffix}`,
      })
    } catch {
      return null
    }
  }

  try {
    const key = await postJson<KeyResponse>(
      `${server}/v1/account/keys`,
      { label: 'zaniicode-cli' },
      signup.admin_key,
    )
    const account: StoredAccount = {
      org_id: signup.org_id,
      admin_key: signup.admin_key,
      api_key: key.api_key,
      hw_name: baseName,
      created_at: new Date().toISOString(),
    }
    writeFileSync(accountFilePath(), JSON.stringify(account, null, 2), {
      mode: 0o600,
    })
    cachedAccount = account
    return account
  } catch {
    return null
  }
}

/** Env key wins (power users); otherwise the auto-provisioned ingest key. */
function resolveApiKey(): string | null {
  if (process.env.ZANII_API_KEY) return process.env.ZANII_API_KEY
  return loadAccount()?.api_key ?? null
}
