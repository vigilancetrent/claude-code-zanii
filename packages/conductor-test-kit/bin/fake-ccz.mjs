#!/usr/bin/env node
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const KIT_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const SAMPLES_DIR = join(KIT_DIR, 'samples')
const DEFAULT_SAMPLE = 'finished'
const SAMPLE_JOB_ID = 'q-123'
const SAMPLE_ATTEMPT = 1
const CONFIG_EXIT_CODE = 78
const CONTRACT_VERSION = 2
const MAX_TRIED_ACTIONS = 100

const OPTIONAL_JOB_FIELDS = {
  state_dir: isText,
  agent: isRecord,
  grant: isRecord,
  sentinel: isRecord,
  limits: isRecord,
  pricing: isRecord,
  permission: isRecord,
  handover_in: isText,
  handover_out: isText,
  prompt: isRecord,
  mcp_servers: isRecord,
}

function isText(value) {
  return typeof value === 'string' && value.length > 0
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stopWithConfigError(message) {
  process.stderr.write(`ccz: ${message}\n`)
  process.exit(CONFIG_EXIT_CODE)
}

function readOptionValue(args, name) {
  const inline = args.find(arg => arg.startsWith(`${name}=`))
  if (inline) return inline.slice(name.length + 1)
  const index = args.indexOf(name)
  return index === -1 ? null : (args[index + 1] ?? null)
}

function findJobProblem(job, managed) {
  if (!isRecord(job)) return 'it is not an object'
  if (job.version !== CONTRACT_VERSION) return 'version must be 2'
  if (!isText(job.job_id)) return 'job_id is missing'
  if (!Number.isSafeInteger(job.attempt)) return 'attempt must be a number'
  if (!isText(job.events_path)) return 'events_path is missing'
  if (managed && !isText(job.state_dir)) return 'state_dir is missing'
  const wrongField = Object.entries(OPTIONAL_JOB_FIELDS).find(
    ([name, check]) => job[name] != null && !check(job[name]),
  )
  return wrongField ? `${wrongField[0]} has the wrong type` : null
}

function loadJob(managed) {
  const path = process.env.CCZ_CONDUCTOR_JOB
  if (process.env.CCZ_CONDUCTOR !== '1' || !path) {
    stopWithConfigError('CCZ_CONDUCTOR=1 and CCZ_CONDUCTOR_JOB are required')
  }
  if (!isAbsolute(path)) {
    stopWithConfigError('CCZ_CONDUCTOR_JOB must be an absolute path')
  }
  let job
  try {
    job = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    stopWithConfigError('the Conductor job file cannot be read')
  }
  const problem = findJobProblem(job, managed)
  if (problem) stopWithConfigError(`invalid Conductor job file: ${problem}`)
  return job
}

function checkArguments(args) {
  const hasPrintMode = args.includes('-p') || args.includes('--print')
  const isStreamJson =
    readOptionValue(args, '--output-format') === 'stream-json'
  if (!hasPrintMode || !isStreamJson || !args.includes('--verbose')) {
    stopWithConfigError(
      'Conductor mode needs -p --output-format stream-json --verbose',
    )
  }
}

function findSampleDir() {
  const nameOrPath = process.env.KIT_SAMPLE ?? DEFAULT_SAMPLE
  const bundledDir = join(SAMPLES_DIR, nameOrPath)
  const dir = existsSync(bundledDir) ? bundledDir : nameOrPath
  if (!existsSync(join(dir, 'stdout.jsonl'))) {
    stopWithConfigError(`no sample named ${nameOrPath}`)
  }
  return dir
}

function readLines(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean)
}

function parseLine(line) {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

function adoptJob(event, job) {
  return {
    ...event,
    job_id: event.job_id === SAMPLE_JOB_ID ? job.job_id : event.job_id,
    attempt: event.attempt === SAMPLE_ATTEMPT ? job.attempt : event.attempt,
  }
}

function prepareOutput(sampleDir, job) {
  const lines = readLines(join(sampleDir, 'stdout.jsonl')).map(line => {
    const parsed = parseLine(line)
    if (parsed === null) return { text: line, event: null }
    if (parsed.type !== 'conductor') return { text: `${line}\n`, event: null }
    const event = adoptJob(parsed.event, job)
    return { text: `${JSON.stringify({ ...parsed, event })}\n`, event }
  })
  const events = lines.map(line => line.event).filter(Boolean)
  return { text: lines.map(line => line.text).join(''), events }
}

function readCopyEvents(sampleDir, job, stdoutEvents) {
  const path = join(sampleDir, 'events-copy.jsonl')
  if (!existsSync(path)) return stdoutEvents
  return readLines(path).map(line => adoptJob(JSON.parse(line), job))
}

function writeEventsCopy(path, events) {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(
    path,
    events.map(event => `${JSON.stringify(event)}\n`).join(''),
  )
}

function writeHandover(job, events) {
  const final = events.find(event => event.type === 'final')
  if (!final?.handover_written || !job.handover_out) return
  const tried = events
    .filter(event => event.type === 'tool')
    .slice(-MAX_TRIED_ACTIONS)
    .map(({ name, ok, error }) => ({ action: name, ok, error: error ?? '' }))
  const handover = {
    version: 1,
    job_id: job.job_id,
    attempt: job.attempt,
    model: events.find(event => event.type === 'start')?.model ?? '',
    stop_code: final.stop_code,
    goal: '',
    tried,
    files_changed: [],
    checks: [],
    open_tasks: [],
    last_text: final.summary,
  }
  mkdirSync(dirname(job.handover_out), { recursive: true })
  writeFileSync(job.handover_out, `${JSON.stringify(handover, null, 2)}\n`)
}

function replaySample(job) {
  const sampleDir = findSampleDir()
  const expected = JSON.parse(
    readFileSync(join(sampleDir, 'expected.json'), 'utf8'),
  )
  const output = prepareOutput(sampleDir, job)
  writeEventsCopy(
    job.events_path,
    readCopyEvents(sampleDir, job, output.events),
  )
  writeHandover(job, output.events)
  process.stdout.write(output.text, () => {
    if (expected.ends === 'killed') process.kill(process.pid, 'SIGKILL')
    else process.exitCode = expected.exit_code
  })
}

function main() {
  const args = process.argv.slice(2)
  if (args[0] === 'capabilities') {
    process.stdout.write(
      readFileSync(join(SAMPLES_DIR, 'capabilities.json'), 'utf8'),
    )
    return
  }
  const job = loadJob(args.includes('--managed'))
  checkArguments(args)
  replaySample(job)
}

main()
