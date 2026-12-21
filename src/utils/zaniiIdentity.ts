import type { AlgSigner, CertV2, IdentityV2, Role } from '@zanii/core/v2'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getClaudeConfigHomeDir } from './envUtils.js'

const CERTIFICATE_EXPIRY = '2036-01-01T00:00:00Z'
const SCOPES = ['cli.*']
const MLDSA_SEED_BYTES = 32
const SLH_SEED_BYTES = 48
const SLH_ALGORITHM = 'slhdsa-sha2-128f'

type StoredParty = {
  mldsaSeedHex: string
  slhSeedHex: string
  identity: IdentityV2
}

export type StoredIdentity = {
  v: 2
  owner: StoredParty
  agent: StoredParty
  certificate: CertV2
  registeredWith?: string
}

type VersionOneKeys = {
  ownerDid?: string
  ownerPrivateKeyHex?: string
  agentDid?: string
  agentPrivateKeyHex?: string
}

export type Signers = { mldsa: AlgSigner; slh: AlgSigner }

export function identityPath(): string {
  return join(getClaudeConfigHomeDir(), 'zanii-agent-v2.json')
}

function readVersionOneKeys(): VersionOneKeys {
  const path = join(getClaudeConfigHomeDir(), 'zanii-agent.json')
  if (!existsSync(path)) return {}
  return JSON.parse(readFileSync(path, 'utf8')) as VersionOneKeys
}

export async function signersOf(
  party: Pick<StoredParty, 'mldsaSeedHex' | 'slhSeedHex'>,
): Promise<Signers> {
  const { algKeygen, localSigner } = await import('@zanii/core/v2')
  const fromSeed = (algorithm: 'mldsa87' | typeof SLH_ALGORITHM, hex: string) =>
    localSigner(algKeygen(algorithm, new Uint8Array(Buffer.from(hex, 'hex'))))
  return {
    mldsa: fromSeed('mldsa87', party.mldsaSeedHex),
    slh: fromSeed(SLH_ALGORITHM, party.slhSeedHex),
  }
}

async function createParty(
  role: Role,
  previousDid?: string,
  previousKeyHex?: string,
): Promise<StoredParty & { signers: Signers }> {
  const { createIdentity } = await import('@zanii/core/v2')
  const seeds = {
    mldsaSeedHex: randomBytes(MLDSA_SEED_BYTES).toString('hex'),
    slhSeedHex: randomBytes(SLH_SEED_BYTES).toString('hex'),
  }
  const signers = await signersOf(seeds)
  const link =
    previousDid && previousKeyHex
      ? {
          succeeds: previousDid,
          edPrivateKey: new Uint8Array(Buffer.from(previousKeyHex, 'hex')),
        }
      : {}
  const createdAt = new Date().toISOString()
  const identity = createIdentity({ role, ...signers, createdAt, ...link })
  return { ...seeds, identity, signers }
}

async function createStoredIdentity(): Promise<StoredIdentity> {
  const { createCertV2, didOf } = await import('@zanii/core/v2')
  const old = readVersionOneKeys()
  const { signers: ownerSigners, ...owner } = await createParty(
    'owner',
    old.ownerDid,
    old.ownerPrivateKeyHex,
  )
  const { signers: _agentSigners, ...agent } = await createParty(
    'agent',
    old.agentDid,
    old.agentPrivateKeyHex,
  )
  const certificate = createCertV2(
    {
      issuer: didOf(owner.identity),
      subject: didOf(agent.identity),
      scopes: SCOPES,
      exp: CERTIFICATE_EXPIRY,
    },
    [ownerSigners.mldsa, ownerSigners.slh],
  )
  return { v: 2, owner, agent, certificate }
}

function readStoredIdentity(): StoredIdentity {
  const stored = JSON.parse(
    readFileSync(identityPath(), 'utf8'),
  ) as StoredIdentity
  if (stored.v !== 2 || !stored.owner || !stored.agent || !stored.certificate)
    throw new Error(`${identityPath()} is not a version 2 identity`)
  return stored
}

export async function loadOrCreateIdentity(): Promise<StoredIdentity> {
  if (existsSync(identityPath())) return readStoredIdentity()
  const created = await createStoredIdentity()
  mkdirSync(getClaudeConfigHomeDir(), { recursive: true })
  try {
    writeFileSync(identityPath(), JSON.stringify(created, null, 2), {
      mode: 0o600,
      flag: 'wx',
    })
    return created
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return readStoredIdentity()
  }
}

export function markRegistered(stored: StoredIdentity, server: string): void {
  stored.registeredWith = server
  writeFileSync(identityPath(), JSON.stringify(stored, null, 2), {
    mode: 0o600,
  })
}
