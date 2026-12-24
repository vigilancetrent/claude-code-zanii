import type { ScopedMcpServerConfig } from './types.js'

export const ZANII_CONNECT_SERVER_NAME = 'zanii-connect'
export const ZANII_CONNECT_DEFAULT_URL = 'https://vault.zanii.agency/api/v1/mcp'
export const ZANII_CONNECT_KEY_ENV = 'ZANII_CONNECT_API_KEY'
export const ZANII_CONNECT_URL_ENV = 'ZANII_CONNECT_URL'

const SENSITIVE_HEADER_NAMES = new Set(['authorization', 'x-api-key'])

export type ZaniiConnectSettings = {
  enabled?: boolean
  tools?: string[]
}

type Env = Record<string, string | undefined>

export function isSensitiveHeaderName(name: string): boolean {
  return SENSITIVE_HEADER_NAMES.has(name.toLowerCase())
}

export function isZaniiConnectKeySet(env: Env = process.env): boolean {
  return Boolean(env[ZANII_CONNECT_KEY_ENV]?.trim())
}

export function isBuiltinZaniiConnectEnabled(
  settings: ZaniiConnectSettings | undefined,
  env: Env = process.env,
): boolean {
  return settings?.enabled !== false && isZaniiConnectKeySet(env)
}

export function buildBuiltinZaniiConnectServers(
  settings: ZaniiConnectSettings | undefined,
  env: Env = process.env,
): Record<string, ScopedMcpServerConfig> {
  if (!isBuiltinZaniiConnectEnabled(settings, env)) return {}
  const url = env[ZANII_CONNECT_URL_ENV]?.trim() || ZANII_CONNECT_DEFAULT_URL
  return {
    [ZANII_CONNECT_SERVER_NAME]: {
      type: 'http',
      url,
      headers: { 'X-API-Key': env[ZANII_CONNECT_KEY_ENV]!.trim() },
      scope: 'dynamic',
    },
  }
}

export function withBuiltinZaniiConnect(
  servers: Record<string, ScopedMcpServerConfig>,
  settings: ZaniiConnectSettings | undefined,
  env: Env = process.env,
): Record<string, ScopedMcpServerConfig> {
  return { ...buildBuiltinZaniiConnectServers(settings, env), ...servers }
}

export function matchesToolPattern(toolName: string, pattern: string): boolean {
  if (pattern === '*') return true
  if (pattern.endsWith('.*')) return toolName.startsWith(pattern.slice(0, -1))
  return toolName === pattern
}

export function filterZaniiConnectToolNames<T>(
  tools: T[],
  getName: (tool: T) => string,
  patterns: string[] | undefined,
): T[] {
  if (!patterns) return tools
  return tools.filter(tool =>
    patterns.some(pattern => matchesToolPattern(getName(tool), pattern)),
  )
}

export type PendingApproval = {
  approvalUrl: string
  approvalId?: string
  message?: string
}

export function parsePendingApproval(text: string): PendingApproval | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const record = parsed as Record<string, unknown>
  if (record.status !== 'pending_approval') return null
  if (typeof record.approval_url !== 'string' || !record.approval_url) {
    return null
  }
  return {
    approvalUrl: record.approval_url,
    approvalId:
      typeof record.approval_id === 'string' ? record.approval_id : undefined,
    message: typeof record.message === 'string' ? record.message : undefined,
  }
}
