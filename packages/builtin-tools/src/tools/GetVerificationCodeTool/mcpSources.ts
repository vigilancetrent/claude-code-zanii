import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { MCPServerConnection } from 'src/services/mcp/types.js'
import { ZANII_CONNECT_SERVER_NAME } from 'src/services/mcp/zaniiConnect.js'
import { CLAUDE_IN_CHROME_MCP_SERVER_NAME } from 'src/utils/claudeInChrome/common.js'
import {
  senderAddressDomain,
  senderMatchesDomain,
  VERIFICATION_EMAIL_MAX_AGE_MINUTES,
} from './verificationCode.js'

export const MCP_CALL_TIMEOUT_MS = 30_000
export const GMAIL_SEARCH_ACTION = 'gmail.search'
export const GMAIL_GET_MESSAGE_ACTION = 'gmail.getMessage'
const GMAIL_SEARCH_MAX_RESULTS = 10
const MAX_MESSAGES_TO_READ = 5
const CLOCK_SKEW_ALLOWANCE_MS = 60_000
const MILLISECONDS_PER_MINUTE = 60_000
const MESSAGE_LIST_KEYS = ['messages', 'emails', 'results', 'items']
const BODY_KEYS = ['body', 'text', 'body_text', 'plain', 'html', 'content']
const TEXT_KEYS = ['subject', 'snippet', ...BODY_KEYS]
const DATE_KEYS = [
  'internalDate',
  'internal_date',
  'date',
  'received_at',
  'timestamp',
]

export class VerificationCodeError extends Error {}

type ToolContent = { type?: string; text?: string }

export type EmailCandidate = {
  senderDomain: string
  receivedAtMs: number
  texts: string[]
}

function connectedClient(
  clients: readonly MCPServerConnection[],
  serverName: string,
): Client | null {
  const connection = clients.find(
    client => client.type === 'connected' && client.name === serverName,
  )
  return connection?.type === 'connected' ? connection.client : null
}

export function chromeClient(
  clients: readonly MCPServerConnection[],
): Client | null {
  return connectedClient(clients, CLAUDE_IN_CHROME_MCP_SERVER_NAME)
}

export function zaniiConnectClient(
  clients: readonly MCPServerConnection[],
): Client | null {
  return connectedClient(clients, ZANII_CONNECT_SERVER_NAME)
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: MCP_CALL_TIMEOUT_MS,
  })
  const content = Array.isArray(result.content)
    ? (result.content as ToolContent[])
    : []
  const text = content
    .filter(part => part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n')
  if (result.isError) throw new VerificationCodeError(`${name} failed`)
  return text
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function parseTabUrl(text: string, tabId: number): string | null {
  for (const line of text.split('\n')) {
    const parsed = parseJson(line.trim()) as {
      availableTabs?: { tabId?: unknown; url?: unknown }[]
    } | null
    const tab = parsed?.availableTabs?.find(entry => entry.tabId === tabId)
    if (tab && typeof tab.url === 'string') return tab.url
  }
  const bullet = new RegExp(`tabId ${tabId}: ".*" \\((\\S+)\\)\\s*$`, 'm')
  return text.match(bullet)?.[1] ?? null
}

export async function readTabUrl(
  client: Client,
  tabId: number,
): Promise<string> {
  const text = await callTool(client, 'tabs_context_mcp', {})
  const url = parseTabUrl(text, tabId)
  if (!url) throw new VerificationCodeError(`Tab ${tabId} was not found.`)
  return url
}

export async function typeIntoTab(
  client: Client,
  tabId: number,
  text: string,
): Promise<void> {
  try {
    await callTool(client, 'computer', { action: 'type', text, tabId })
  } catch {
    throw new VerificationCodeError(
      'Could not type into the tab. Nothing was entered.',
    )
  }
}

export async function findGmailConnectionId(client: Client): Promise<string> {
  const { resources } = await client.listResources(undefined, {
    timeout: MCP_CALL_TIMEOUT_MS,
  })
  for (const resource of resources) {
    const id = resource.uri.match(/^zanii:\/\/connection\/(.+)$/)?.[1]
    if (!id) continue
    if (/^gmail\b/i.test(resource.name)) return id
  }
  throw new VerificationCodeError(
    'No Gmail account is linked in Zanii Connect.',
  )
}

function stringField(
  record: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
    if (typeof value === 'number') return String(value)
  }
  return null
}

function parseReceivedAt(record: Record<string, unknown>): number | null {
  const raw = stringField(record, DATE_KEYS)
  if (!raw) return null
  if (/^\d{12,}$/.test(raw)) return Number(raw)
  if (/^\d{9,11}$/.test(raw)) return Number(raw) * 1000
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? null : parsed
}

function messageList(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload as Record<string, unknown>[]
  if (!payload || typeof payload !== 'object') return []
  const record = payload as Record<string, unknown>
  for (const key of MESSAGE_LIST_KEYS) {
    if (Array.isArray(record[key]))
      return record[key] as Record<string, unknown>[]
  }
  return []
}

function textsOf(record: Record<string, unknown>): string[] {
  return TEXT_KEYS.map(key => record[key]).filter(
    (value): value is string => typeof value === 'string',
  )
}

export function isFresh(receivedAtMs: number, nowMs: number): boolean {
  const maxAgeMs = VERIFICATION_EMAIL_MAX_AGE_MINUTES * MILLISECONDS_PER_MINUTE
  return (
    receivedAtMs >= nowMs - maxAgeMs &&
    receivedAtMs <= nowMs + CLOCK_SKEW_ALLOWANCE_MS
  )
}

export function buildGmailQuery(siteDomain: string, nowMs: number): string {
  const maxAgeMs = VERIFICATION_EMAIL_MAX_AGE_MINUTES * MILLISECONDS_PER_MINUTE
  const afterSeconds = Math.floor((nowMs - maxAgeMs) / 1000)
  return `from:${siteDomain} after:${afterSeconds}`
}

async function readMessageTexts(
  client: Client,
  connectionId: string,
  record: Record<string, unknown>,
): Promise<string[]> {
  const texts = textsOf(record)
  const hasBody = BODY_KEYS.some(key => typeof record[key] === 'string')
  const messageId = stringField(record, ['id', 'message_id'])
  if (hasBody || !messageId) return texts
  const full = parseJson(
    await callTool(client, GMAIL_GET_MESSAGE_ACTION, {
      connection_id: connectionId,
      message_id: messageId,
    }),
  )
  if (!full || typeof full !== 'object') return texts
  return [...texts, ...textsOf(full as Record<string, unknown>)]
}

export async function findRecentVerificationEmails(
  client: Client,
  siteDomain: string,
  nowMs: number,
): Promise<EmailCandidate[]> {
  const connectionId = await findGmailConnectionId(client)
  const payload = parseJson(
    await callTool(client, GMAIL_SEARCH_ACTION, {
      connection_id: connectionId,
      query: buildGmailQuery(siteDomain, nowMs),
      max_results: GMAIL_SEARCH_MAX_RESULTS,
    }),
  )
  const candidates: EmailCandidate[] = []
  for (const record of messageList(payload)) {
    if (candidates.length >= MAX_MESSAGES_TO_READ) break
    const from = stringField(record, ['from', 'sender', 'From'])
    const senderDomain = from ? senderAddressDomain(from) : null
    if (!senderDomain || !senderMatchesDomain(senderDomain, siteDomain))
      continue
    const receivedAtMs = parseReceivedAt(record)
    if (receivedAtMs === null || !isFresh(receivedAtMs, nowMs)) continue
    candidates.push({
      senderDomain,
      receivedAtMs,
      texts: await readMessageTexts(client, connectionId, record),
    })
  }
  return candidates
}
