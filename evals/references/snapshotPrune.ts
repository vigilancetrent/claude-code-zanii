import type { Reference } from './types'

export const snapshotPruneReference: Reference = {
  files: {
    'src/failure.js': `export class Failure extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
`,
    'src/options.js': String.raw`import { Failure } from './failure.js'

const HOUR_MS = 3_600_000
const COUNTS = ['last', 'daily', 'weekly', 'monthly']
const RULES = [...COUNTS, 'within']
const WITH_VALUE = [...RULES, 'tag']
const usageError = text => new Failure(2, text + '\nUsage: node src/prune.js <file> [options]')

function parseValue(name, text) {
  if (name === 'tag') return text
  if (name === 'within') {
    const match = /^(\d+)([hd])$/.exec(text)
    if (match) return Number(match[1]) * HOUR_MS * (match[2] === 'd' ? 24 : 1)
  } else if (/^\d+$/.test(text)) return Number(text)
  throw usageError('Bad value for --' + name + ': ' + text)
}

export function parseOptions(words) {
  const options = { tags: [], files: [], json: false }
  const queue = [...words]
  while (queue.length) {
    const word = queue.shift()
    if (word === '-' || !word.startsWith('-')) {
      options.files.push(word)
      continue
    }
    if (word === '--json') {
      options.json = true
      continue
    }
    const [, name, inline] = /^--([a-z]+)(?:=(.*))?$/s.exec(word) ?? []
    if (!WITH_VALUE.includes(name)) throw usageError('Unknown option: ' + word)
    if (inline === undefined && queue.length === 0) throw usageError('Missing value: --' + name)
    const value = parseValue(name, inline ?? queue.shift())
    if (name === 'tag') options.tags.push(value)
    else options[name] = value
  }
  if (options.files.length === 0) throw usageError('No file given')
  if (options.files.length > 1) throw usageError('More than one file given')
  if (!RULES.some(name => options[name] !== undefined)) throw usageError('No rule given')
  return options
}
`,
    'src/backups.js': String.raw`import { Failure } from './failure.js'

const FULL_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/

function parseLine(line) {
  try {
    const { id, time, tags = [], pinned = false } = JSON.parse(line)
    const ms = typeof time === 'string' && FULL_TIME.test(time) ? Date.parse(time) : Number.NaN
    return typeof id === 'string' && id && Number.isFinite(ms) ? { id, ms, tags, pinned } : null
  } catch {
    return null
  }
}

export function readBackups(text) {
  const backups = []
  const ids = new Set()
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue
    const backup = parseLine(line)
    if (!backup) throw new Failure(1, 'Line ' + (index + 1) + ': not a backup')
    if (ids.has(backup.id)) throw new Failure(1, 'Line ' + (index + 1) + ': duplicate id ' + backup.id)
    ids.add(backup.id)
    backups.push(backup)
  }
  return backups.reverse().sort((a, b) => b.ms - a.ms)
}
`,
    'src/rules.js': `const DAY_MS = 86_400_000
const DAYS_FROM_MONDAY_TO_EPOCH = 3

const PERIODS = {
  daily: ms => Math.floor(ms / DAY_MS),
  weekly: ms => Math.floor((Math.floor(ms / DAY_MS) + DAYS_FROM_MONDAY_TO_EPOCH) / 7),
  monthly: ms => new Date(ms).toISOString().slice(0, 7),
}

function newestOfPeriods(backups, periodOf, count) {
  const newest = new Map()
  for (const backup of backups) {
    const period = periodOf(backup.ms)
    if (!newest.has(period)) newest.set(period, backup)
  }
  return new Set([...newest.values()].slice(0, count))
}

export function reasonsFor(backups, options) {
  const kept = { last: new Set(backups.slice(0, options.last ?? 0)) }
  for (const [name, periodOf] of Object.entries(PERIODS)) kept[name] = newestOfPeriods(backups, periodOf, options[name] ?? 0)
  kept.within = new Set(options.within === undefined ? [] : backups.filter(({ ms }) => backups[0].ms - ms <= options.within))
  kept.pinned = new Set(backups.filter(backup => backup.pinned === true))
  return backups.map(backup => ({ id: backup.id, reasons: Object.keys(kept).filter(name => kept[name].has(backup)) }))
}
`,
    'src/prune.js': String.raw`import { readFileSync } from 'node:fs'
import { readBackups } from './backups.js'
import { Failure } from './failure.js'
import { parseOptions } from './options.js'
import { reasonsFor } from './rules.js'

function readInput(file) {
  try {
    return readFileSync(file === '-' ? 0 : file, 'utf8')
  } catch {
    throw new Failure(1, 'Cannot read: ' + file)
  }
}

function report(results, json) {
  const keep = results.filter(({ reasons }) => reasons.length > 0)
  const remove = results.filter(({ reasons }) => reasons.length === 0)
  if (results.length > 0 && keep.length === 0) throw new Failure(3, 'Refusing to remove everything')
  if (json) return JSON.stringify({ keep, remove: remove.map(({ id }) => id) })
  const lines = results.map(({ id, reasons }) => (reasons.length ? 'keep ' + id + ' ' + reasons.join(',') : 'remove ' + id))
  return [...lines, keep.length + ' kept, ' + remove.length + ' removed'].join('\n')
}

try {
  const options = parseOptions(process.argv.slice(2))
  const all = readBackups(readInput(options.files[0]))
  const wanted = options.tags.length ? all.filter(({ tags }) => options.tags.some(tag => tags.includes(tag))) : all
  console.log(report(reasonsFor(wanted, options), options.json))
} catch (error) {
  if (!(error instanceof Failure)) throw error
  console.error(error.message)
  process.exitCode = error.code
}
`,
  },
  wrong: [
    {
      name: 'takes the calendar year and month from the text of the time, not from UTC',
      edits: [
        {
          file: 'src/backups.js',
          find: '{ id, ms, tags, pinned }',
          put: "{ id, ms: Date.parse(time.replace(/(Z|[+-]\\d\\d:?\\d\\d)$/, 'Z')), tags, pinned }",
        },
      ],
    },
    {
      name: 'keeps the older of two backups with the same time',
      edits: [
        {
          file: 'src/backups.js',
          find: 'backups.reverse().sort(',
          put: 'backups.sort(',
        },
      ],
    },
  ],
}
