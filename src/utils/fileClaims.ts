import { resolve } from 'path'

type Claim = { agentId: string; label: string }

const claims = new Map<string, Claim>()
const parents = new Map<string, string | undefined>()
const labels = new Map<string, string>()

function claimKey(path: string): string {
  const full = resolve(path)
  return process.platform === 'win32' ? full.toLowerCase() : full
}

function isAncestor(candidate: string, agentId: string | undefined): boolean {
  const seen = new Set<string>()
  let current = agentId
  while (current && !seen.has(current)) {
    if (current === candidate) return true
    seen.add(current)
    current = parents.get(current)
  }
  return false
}

export function startAgentClaims(
  agentId: string,
  parentId: string | undefined,
  label: string,
): void {
  parents.set(agentId, parentId)
  labels.set(agentId, label)
}

export function endAgentClaims(agentId: string): void {
  for (const [path, claim] of claims)
    if (claim.agentId === agentId) claims.delete(path)
  parents.delete(agentId)
  labels.delete(agentId)
}

export function claimFile(
  path: string,
  agentId: string | undefined,
): string | undefined {
  const key = claimKey(path)
  const claim = claims.get(key)
  if (claim && !isAncestor(claim.agentId, agentId))
    return `${path} is being changed by another running agent (${claim.label}). Two agents must not change the same file at the same time. Work on your other files first. If your task needs this file, leave it and say in your answer what should change in it. It is free again when that agent finishes.`
  if (agentId && parents.has(agentId) && !claim)
    claims.set(key, { agentId, label: labels.get(agentId) ?? agentId })
  return undefined
}
