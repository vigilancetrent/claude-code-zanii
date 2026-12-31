import {
  ENVELOPE_FIELDS,
  EVENT_FIELDS,
  findFieldProblems,
  STATUS_BY_STOP_CODE,
} from './contractTables.js'

export type KitEvent = Record<string, unknown> & {
  seq: number
  type: string
  job_id: string
  attempt: number
}

export type StreamProblem =
  | 'unreadable_line'
  | 'sequence_gap'
  | 'sequence_repeat'
  | 'wrong_job'
  | 'wrong_attempt'
  | 'event_after_final'
  | 'missing_final'

export type StreamReport = {
  status: string | null
  stop_code: string | null
  intact: boolean
  problems: StreamProblem[]
  fieldProblems: string[]
  events: KitEvent[]
  final: KitEvent | null
}

type JobIdentity = { jobId: string; attempt: number }

const SUMMED_FIELDS = [
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cost_micros',
] as const

function readEvents(stdout: string): {
  events: KitEvent[]
  unreadable: boolean
} {
  const events: KitEvent[] = []
  let unreadable = false
  for (const line of stdout.split('\n')) {
    if (line === '') continue
    try {
      const parsed = JSON.parse(line)
      if (parsed.type !== 'conductor') continue
      if (typeof parsed.event?.seq === 'number') events.push(parsed.event)
      else unreadable = true
    } catch {
      unreadable = true
    }
  }
  return { events, unreadable }
}

function findOrderProblems(
  events: KitEvent[],
  job: JobIdentity,
): StreamProblem[] {
  const problems: StreamProblem[] = []
  let previousSeq = 0
  let finalSeen = false
  for (const event of events) {
    if (finalSeen) problems.push('event_after_final')
    if (event.seq <= previousSeq) problems.push('sequence_repeat')
    if (event.seq > previousSeq + 1) problems.push('sequence_gap')
    if (event.job_id !== job.jobId) problems.push('wrong_job')
    if (event.attempt !== job.attempt) problems.push('wrong_attempt')
    if (event.type === 'final') finalSeen = true
    previousSeq = event.seq
  }
  if (!finalSeen) problems.push('missing_final')
  return problems
}

function describeFieldProblems(event: KitEvent): string[] {
  const fields = EVENT_FIELDS[event.type]
  if (!fields) return [`seq ${event.seq}: unknown type ${event.type}`]
  return findFieldProblems(event, { ...ENVELOPE_FIELDS, ...fields }).map(
    problem => `seq ${event.seq} ${event.type}: ${problem}`,
  )
}

export function validateStream(stdout: string, job: JobIdentity): StreamReport {
  const { events, unreadable } = readEvents(stdout)
  const problems = new Set<StreamProblem>(unreadable ? ['unreadable_line'] : [])
  for (const problem of findOrderProblems(events, job)) problems.add(problem)
  const final = events.find(event => event.type === 'final') ?? null
  return {
    status: final ? String(final.status) : null,
    stop_code: final ? String(final.stop_code) : null,
    intact: problems.size === 0,
    problems: [...problems],
    fieldProblems: events.flatMap(describeFieldProblems),
    events,
    final,
  }
}

function sumKnown(events: KitEvent[], field: string): number | null {
  const known = events.map(event => event[field]).filter(value => value != null)
  if (known.length === 0) return null
  return known.reduce<number>((total, value) => total + Number(value), 0)
}

function describeKnowledge(events: KitEvent[], field: string): string {
  const knownCount = events.filter(event => event[field] !== null).length
  if (knownCount === 0) return 'unknown'
  return knownCount === events.length ? 'known' : 'partial'
}

export function findFinalMismatches(report: StreamReport): string[] {
  const { final, events } = report
  if (!final) return ['final is missing']
  const ofType = (type: string) => events.filter(event => event.type === type)
  const requests = ofType('request')
  const tools = ofType('tool')
  const expected: Record<string, unknown> = {
    status: STATUS_BY_STOP_CODE[String(final.stop_code)],
    turns: ofType('turn').length,
    requests: requests.length,
    tool_calls: tools.length,
    tool_errors: tools.filter(tool => !tool.ok).length,
    tokens_status: describeKnowledge(requests, 'input_tokens'),
    cost_status: describeKnowledge(requests, 'cost_micros'),
    handover_written: final.stop_code !== 'finished',
  }
  for (const field of SUMMED_FIELDS) expected[field] = sumKnown(requests, field)
  return Object.keys(expected).filter(name => final[name] !== expected[name])
}
