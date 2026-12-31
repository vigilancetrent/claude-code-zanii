import { AsyncLocalStorage } from 'async_hooks'
import { getAgentContext } from '../utils/agentContext.js'
import type { RequestPurpose } from './eventSchema.js'

const SOURCE_HEADER = 'x-ccz-request-source'
const AGENT_HEADER = 'x-ccz-request-agent'

const SUMMARY_SOURCES = new Set([
  'compact',
  'session_memory',
  'agent_summary',
  'away_summary',
  'tool_use_summary_generation',
])
const SAFETY_SOURCES = new Set([
  'auto_mode',
  'auto_mode_critique',
  'yolo_classifier',
  'bash_classifier',
  'bash_extract_prefix',
  'permission_explainer',
])
const HELPER_SOURCES = new Set(['hook_agent', 'verification_agent', 'workflow'])
const MAIN_SOURCES = new Set(['sdk', 'user', 'main_loop'])
const MAIN_SOURCE_PREFIX = 'repl_main_thread'
const HELPER_SOURCE_PREFIX = 'agent:'

export type RequestOrigin = { purpose: RequestPurpose; agent: string | null }

const sideRequestSource = new AsyncLocalStorage<string>()

export function runAsSideRequest<T>(source: string, run: () => T): T {
  return sideRequestSource.run(source, run)
}

export function buildSourceHeaders(
  source: string | undefined,
  agentId: string | undefined,
): Record<string, string> {
  return {
    [SOURCE_HEADER]: encodeURIComponent(source ?? ''),
    ...(agentId && { [AGENT_HEADER]: encodeURIComponent(agentId) }),
  }
}

function isMainSource(source: string): boolean {
  return MAIN_SOURCES.has(source) || source.startsWith(MAIN_SOURCE_PREFIX)
}

export function purposeOf(source: string, insideHelper: boolean) {
  if (SUMMARY_SOURCES.has(source)) return 'summary'
  if (SAFETY_SOURCES.has(source)) return 'safety'
  if (HELPER_SOURCES.has(source)) return 'helper'
  if (source.startsWith(HELPER_SOURCE_PREFIX)) return 'helper'
  if (isMainSource(source)) return insideHelper ? 'helper' : 'main'
  return 'other'
}

export function removeSourceHeaders(headers: Headers): void {
  headers.delete(SOURCE_HEADER)
  headers.delete(AGENT_HEADER)
}

function readHeader(headers: Headers, name: string): string | null {
  const value = headers.get(name)
  return value === null ? null : decodeURIComponent(value)
}

export function readRequestOrigin(headers: Headers): RequestOrigin {
  const taggedSource = readHeader(headers, SOURCE_HEADER)
  const taggedAgent = readHeader(headers, AGENT_HEADER)
  const source = taggedSource ?? sideRequestSource.getStore() ?? ''
  const runningAgent = getAgentContext()?.agentId ?? null
  const purpose = purposeOf(source, runningAgent !== null)
  const agent = runningAgent ?? (purpose === 'helper' ? taggedAgent : null)
  return { purpose, agent }
}
