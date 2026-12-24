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
const SENDER_KEYS = ['from', 'sender', 'From']
const TEXT_MIME_TYPES = new Set(['text/plain', 'text/html'])
const MAX_MIME_DEPTH = 8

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

export async function findGmailConnectionIds(
  client: Client,
): Promise<string[]> {
  const { resources } = await client.listResources(undefined, {
    timeout: MCP_CALL_TIMEOUT_MS,
  })
  const ids = resources
    .filter(resource => /^gmail\b/i.test(resource.name))
    .map(resource => resource.uri.match(/^zanii:\/\/connection\/(.+)$/)?.[1])
    .filter((id): id is string => Boolean(id))
  if (ids.length === 0)
    throw new VerificationCodeError(
      'No Gmail account is linked in Zanii Connect.',
    )
  return ids
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function unwrapResult(payload: unknown): unknown {
  const record = asRecord(payload)
  if (!record) return payload
  if (typeof record.error === 'string') return null
  return record.result !== undefined ? record.result : payload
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

function headerValue(
  message: Record<string, unknown>,
  name: string,
): string | null {
  const headers = asRecord(message.payload)?.headers
  if (!Array.isArray(headers)) return null
  for (const header of headers) {
    const entry = asRecord(header)
    if (
      typeof entry?.name === 'string' &&
      entry.name.toLowerCase() === name.toLowerCase() &&
      typeof entry.value === 'string'
    )
      return entry.value
  }
  return null
}

export function decodeBase64Url(data: string): string {
  try {
    return Buffer.from(
      data.replace(/-/g, '+').replace(/_/g, '/'),
      'base64',
    ).toString('utf8')
  } catch {
    return ''
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
}

function mimeTexts(part: unknown, depth = 0): string[] {
  const record = asRecord(part)
  if (!record || depth > MAX_MIME_DEPTH) return []
  const texts: string[] = []
  const mimeType = typeof record.mimeType === 'string' ? record.mimeType : ''
  const data = asRecord(record.body)?.data
  if (TEXT_MIME_TYPES.has(mimeType) && typeof data === 'string') {
    const decoded = decodeBase64Url(data)
    texts.push(mimeType === 'text/html' ? stripHtml(decoded) : decoded)
  }
  if (Array.isArray(record.parts))
    for (const child of record.parts) texts.push(...mimeTexts(child, depth + 1))
  return texts
}

function parseDate(raw: string | null): number | null {
  if (!raw) return null
  if (/^\d{12,}$/.test(raw)) return Number(raw)
  if (/^\d{9,11}$/.test(raw)) return Number(raw) * 1000
  const parsed = Date.parse(raw)
  return Number.isNaN(parsed) ? null : parsed
}

export type NormalizedEmail = {
  from: string | null
  receivedAtMs: number | null
  texts: string[]
}

export function normalizeEmail(raw: unknown): NormalizedEmail {
  const message = asRecord(raw) ?? {}
  const subject = headerValue(message, 'Subject')
  const flatTexts = TEXT_KEYS.map(key => message[key]).filter(
    (value): value is string => typeof value === 'string',
  )
  return {
    from: stringField(message, SENDER_KEYS) ?? headerValue(message, 'From'),
    receivedAtMs: parseDate(
      stringField(message, DATE_KEYS) ?? headerValue(message, 'Date'),
    ),
    texts: [
      ...(subject ? [subject] : []),
      ...flatTexts,
      ...mimeTexts(message.payload),
    ],
  }
}

function messageList(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload as Record<string, unknown>[]
  const record = asRecord(payload)
  if (!record) return []
  for (const key of MESSAGE_LIST_KEYS) {
    if (Array.isArray(record[key]))
      return record[key] as Record<string, unknown>[]
  }
  return []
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

async function readFullEmail(
  client: Client,
  connectionId: string,
  entry: Record<string, unknown>,
): Promise<NormalizedEmail> {
  const summary = normalizeEmail(entry)
  const hasBody = BODY_KEYS.some(key => typeof entry[key] === 'string')
  const messageId = stringField(entry, ['id', 'message_id'])
  if ((summary.from && summary.receivedAtMs !== null && hasBody) || !messageId)
    return summary
  const full = normalizeEmail(
    unwrapResult(
      parseJson(
        await callTool(client, GMAIL_GET_MESSAGE_ACTION, {
          connection_id: connectionId,
          message_id: messageId,
        }),
      ),
    ),
  )
  return {
    from: full.from ?? summary.from,
    receivedAtMs: full.receivedAtMs ?? summary.receivedAtMs,
    texts: [...summary.texts, ...full.texts],
  }
}

async function searchOneInbox(
  client: Client,
  connectionId: string,
  siteDomain: string,
  nowMs: number,
): Promise<EmailCandidate[]> {
  const listing = unwrapResult(
    parseJson(
      await callTool(client, GMAIL_SEARCH_ACTION, {
        connection_id: connectionId,
        query: buildGmailQuery(siteDomain, nowMs),
        max_results: GMAIL_SEARCH_MAX_RESULTS,
      }),
    ),
  )
  const candidates: EmailCandidate[] = []
  for (const entry of messageList(listing).slice(0, MAX_MESSAGES_TO_READ)) {
    const email = await readFullEmail(client, connectionId, entry)
    const senderDomain = email.from ? senderAddressDomain(email.from) : null
    if (!senderDomain || !senderMatchesDomain(senderDomain, siteDomain))
      continue
    if (email.receivedAtMs === null || !isFresh(email.receivedAtMs, nowMs))
      continue
    candidates.push({
      senderDomain,
      receivedAtMs: email.receivedAtMs,
      texts: email.texts,
    })
  }
  return candidates
}

export async function findRecentVerificationEmails(
  client: Client,
  siteDomain: string,
  nowMs: number,
): Promise<EmailCandidate[]> {
  const candidates: EmailCandidate[] = []
  for (const connectionId of await findGmailConnectionIds(client)) {
    try {
      candidates.push(
        ...(await searchOneInbox(client, connectionId, siteDomain, nowMs)),
      )
    } catch (error) {
      if (!(error instanceof VerificationCodeError)) throw error
    }
  }
  return candidates
}
