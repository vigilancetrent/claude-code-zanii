import { readdir, readFile, stat } from 'fs/promises'
import { join } from 'path'
import { getProjectDir, getProjectsDir } from './sessionStorage.js'
import { type HarnessEvent, readHarnessEvents } from './harnessEvents.js'
import { summarizeTurns, type TurnStats } from './harnessTurns.js'

const MAX_FILE_BYTES = 100_000_000
const REFUSED =
  /requires? (?:explicit )?approval|was blocked|permission (?:to use|denied)|expansion obfuscation|Contains subshell|user doesn't want/i

type Usage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}
type Block = {
  type: string
  id?: string
  name?: string
  content?: unknown
  is_error?: boolean
  tool_use_id?: string
  thinking?: string
}
type Row = {
  type?: string
  subtype?: string
  timestamp?: string
  isMeta?: boolean
  message?: { id?: string; model?: string; usage?: Usage; content?: unknown }
}
type ToolCount = { calls: number; errors: number; refused: number }
export type ModelCount = {
  requests: number
  inputTokens: number
  cachedTokens: number
  outputTokens: number
  thinkingChars: number
  toolCalls: number
  toolErrors: number
}
export type HarnessMetrics = {
  sessions: number
  agentRuns: number
  userTurns: number
  compactions: number
  models: Record<string, ModelCount>
  tools: Record<string, ToolCount>
  events: Record<string, number>
  turns?: Record<string, TurnStats>
}

export function emptyMetrics(): HarnessMetrics {
  return {
    sessions: 0,
    agentRuns: 0,
    userTurns: 0,
    compactions: 0,
    models: {},
    tools: {},
    events: {},
  }
}

function newModelCount(): ModelCount {
  return {
    requests: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    thinkingChars: 0,
    toolCalls: 0,
    toolErrors: 0,
  }
}

function blocksOf(row: Row): Block[] {
  const content = row.message?.content
  return Array.isArray(content) ? (content as Block[]) : []
}

function addUsage(model: ModelCount, usage: Usage | undefined): void {
  const cached = usage?.cache_read_input_tokens ?? 0
  model.requests++
  model.cachedTokens += cached
  model.inputTokens +=
    (usage?.input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0) +
    cached
  model.outputTokens += usage?.output_tokens ?? 0
}

export function addTranscript(
  metrics: HarnessMetrics,
  rows: Row[],
  since = 0,
): void {
  const replies = new Map<string, { model: ModelCount; usage?: Usage }>()
  const callOwners = new Map<string, { tool: string; model: ModelCount }>()
  for (const row of rows) {
    if (row.timestamp && Date.parse(row.timestamp) < since) continue
    if (row.type === 'system' && row.subtype === 'compact_boundary')
      metrics.compactions++
    if (row.type === 'assistant' && row.message?.model) {
      if (row.message.model.startsWith('<')) continue
      metrics.models[row.message.model] ??= newModelCount()
      const model = metrics.models[row.message.model]!
      const replyId = row.message.id ?? ''
      const earlier = replies.get(replyId)?.usage
      const usage = row.message.usage
      if ((usage?.output_tokens ?? 0) >= (earlier?.output_tokens ?? 0))
        replies.set(replyId, { model, usage })
      for (const block of blocksOf(row)) {
        if (block.type === 'thinking')
          model.thinkingChars += block.thinking?.length ?? 0
        if (block.type !== 'tool_use' || !block.id) continue
        const tool = block.name ?? 'unknown'
        metrics.tools[tool] ??= { calls: 0, errors: 0, refused: 0 }
        metrics.tools[tool]!.calls++
        model.toolCalls++
        callOwners.set(block.id, { tool, model })
      }
    }
    if (row.type !== 'user') continue
    const results = blocksOf(row).filter(block => block.type === 'tool_result')
    if (!results.length && !row.isMeta) metrics.userTurns++
    for (const result of results) {
      const owner = callOwners.get(result.tool_use_id ?? '')
      if (!owner || !result.is_error) continue
      const count = metrics.tools[owner.tool]!
      if (REFUSED.test(JSON.stringify(result.content))) count.refused++
      else count.errors++
      owner.model.toolErrors++
    }
  }
  for (const { model, usage } of replies.values()) addUsage(model, usage)
}

function countEvents(events: HarnessEvent[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const { event } of events)
    if (event !== 'turn') counts[event] = (counts[event] ?? 0) + 1
  return counts
}

async function findTranscripts(folder: string): Promise<string[]> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => [])
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.jsonl'))
    .map(entry => join(entry.parentPath, entry.name))
}

function parseRows(text: string): Row[] {
  return text.split('\n').flatMap(line => {
    try {
      return line ? [JSON.parse(line) as Row] : []
    } catch {
      return []
    }
  })
}

export async function collectMetrics(options: {
  days: number
  project?: string
}): Promise<HarnessMetrics> {
  const since = Date.now() - options.days * 24 * 60 * 60_000
  const folder = options.project
    ? getProjectDir(options.project)
    : getProjectsDir()
  const metrics = emptyMetrics()
  for (const path of await findTranscripts(folder)) {
    const info = await stat(path).catch(() => undefined)
    if (!info || info.mtimeMs < since || info.size > MAX_FILE_BYTES) continue
    if (/[\\/]subagents[\\/]/.test(path)) metrics.agentRuns++
    else metrics.sessions++
    addTranscript(metrics, parseRows(await readFile(path, 'utf8')), since)
  }
  const events = await readHarnessEvents(since)
  metrics.events = countEvents(events)
  metrics.turns = summarizeTurns(events)
  return metrics
}

const percent = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '-'
const thousands = (value: number) => value.toLocaleString('en-US')
const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)}s`

function table(header: string[], rows: string[][]): string {
  const widths = header.map((title, column) =>
    Math.max(title.length, ...rows.map(row => row[column]!.length)),
  )
  return [header, ...rows]
    .map(row =>
      row
        .map((cell, column) =>
          column ? cell.padStart(widths[column]!) : cell.padEnd(widths[0]!),
        )
        .join('  '),
    )
    .join('\n')
}

export function formatMetrics(metrics: HarnessMetrics, days: number): string {
  const models = Object.entries(metrics.models)
    .sort((a, b) => b[1].requests - a[1].requests)
    .map(([name, count]) => [
      name,
      thousands(count.requests),
      thousands(count.inputTokens),
      percent(count.cachedTokens, count.inputTokens),
      thousands(count.outputTokens),
      thousands(count.toolCalls),
      percent(count.toolErrors, count.toolCalls),
    ])
  const tools = Object.entries(metrics.tools)
    .sort((a, b) => b[1].calls - a[1].calls)
    .slice(0, 15)
    .map(([name, count]) => [
      name,
      thousands(count.calls),
      percent(count.errors, count.calls),
      percent(count.refused, count.calls),
    ])
  const events = Object.entries(metrics.events)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => [name.replaceAll('_', ' '), thousands(count)])
  const turns = Object.entries(metrics.turns ?? {})
    .sort((a, b) => b[1].turns - a[1].turns)
    .map(([name, stats]) => [
      name,
      thousands(stats.turns),
      seconds(stats.medianMs),
      seconds(stats.p90Ms),
      stats.modelWaitShare === null
        ? '-'
        : `${Math.round(stats.modelWaitShare * 100)}%`,
      percent(stats.toolFailures, stats.toolCalls),
      percent(stats.checked, stats.turns),
      percent(stats.failed, stats.turns),
      percent(stats.unchecked, stats.turns),
      percent(stats.noVerdict, stats.turns),
    ])
  return [
    `Last ${days} days: ${thousands(metrics.sessions)} sessions, ${thousands(metrics.userTurns)} requests from the user, ${thousands(metrics.agentRuns)} sub-agent runs, ${thousands(metrics.compactions)} compactions`,
    table(
      [
        'Model',
        'Replies',
        'Tokens in',
        'Cached',
        'Tokens out',
        'Tool calls',
        'Failed',
      ],
      models,
    ),
    table(['Tool', 'Calls', 'Errors', 'Refused'], tools),
    events.length
      ? table(['Harness event', 'Times'], events)
      : 'No harness events recorded.',
    ...(turns.length
      ? [
          `Turns of interactive sessions, all projects:\n${table(
            [
              'Model',
              'Turns',
              'Median',
              '90th pct',
              'Model wait',
              'Tools failed',
              'Checked',
              'Failed',
              'Unchecked',
              'No verdict',
            ],
            turns,
          )}`,
        ]
      : []),
  ].join('\n\n')
}
