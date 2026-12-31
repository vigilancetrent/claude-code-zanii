import { wholeMinutes } from '../hard/wholeMinutes'
import type { Reference } from './types'

const { files } = wholeMinutes

export const wholeMinutesReference: Reference = {
  files: {
    'src/duration.js': String.raw`const HOUR = 60
const LONGEST = 24 * HOUR
const PRECISION = 1e6

export function hoursToMinutes(hours) {
  return Math.floor(Math.round(hours * HOUR * PRECISION) / PRECISION + 0.5)
}

function readMinutes(text) {
  const clock = /^(\d+):([0-5]\d)$/.exec(text)
  if (clock) return Number(clock[1]) * HOUR + Number(clock[2])
  const parts = /^(?:(\d+)h)? ?(?:(\d+)m)?$/.exec(text)
  if (parts) return Number(parts[1] ?? 0) * HOUR + Number(parts[2] ?? 0)
  const hours = /^(\d+(?:[.,]\d+)?)h?$/.exec(text)
  return hours ? hoursToMinutes(Number(hours[1].replace(',', '.'))) : 0
}

export function parseDuration(text) {
  const minutes = readMinutes(text)
  if (minutes < 1 || minutes > LONGEST) throw new Error('Bad duration: ' + text)
  return minutes
}

export function showHours(minutes) {
  const hundredths = Math.floor((minutes * 100 + HOUR / 2) / HOUR)
  return Math.floor(hundredths / 100) + '.' + String(hundredths % 100).padStart(2, '0')
}
`,
    'src/entries.js': files['src/entries.js']
      .replace(
        'hours: parseDuration(duration)',
        'minutes: parseDuration(duration)',
      )
      .replace('entry.hours =', 'entry.minutes ='),
    'src/timer.js': `const MINUTE_MS = 60_000

export function startTimer(book, { person, project, note = '' }, now) {
  book.project(project)
  return { person, project, note, started: now }
}

export function stopTimer(book, timer, now) {
  const elapsed = now - timer.started
  const minutes = elapsed > 0 ? Math.max(1, Math.floor(elapsed / MINUTE_MS)) : 0
  const day = new Date(timer.started).toISOString().slice(0, 10)
  const entry = { id: ++book.lastId, person: timer.person, project: timer.project, day, minutes, note: timer.note }
  if (minutes > 0) book.entries.push(entry)
  return { ...entry }
}
`,
    'src/totals.js': `export function sumMinutes(entries) {
  return entries.reduce((sum, entry) => sum + entry.minutes, 0)
}

export function groupMinutes(entries, keyOf) {
  const groups = new Map()
  for (const entry of entries) {
    const key = keyOf(entry)
    groups.set(key, (groups.get(key) ?? 0) + entry.minutes)
  }
  return groups
}
`,
    'src/report.js': files['src/report.js']
      .replaceAll('groupHours', 'groupMinutes')
      .replaceAll('sumHours', 'sumMinutes')
      .replace('[id, hours]', '[id, minutes]')
      .replace('showHours(hours)', 'showHours(minutes)'),
    'src/invoice.js': `import { showHours } from './duration.js'
import { sumMinutes } from './totals.js'

export function invoice(book, projectIds) {
  const lines = projectIds.map(id => {
    const project = book.project(id)
    const minutes = sumMinutes(book.entries.filter(entry => entry.project === id))
    return { project: project.name, hours: showHours(minutes), cents: Math.floor((minutes * project.hourCents + 30) / 60) }
  })
  return { lines, totalCents: lines.reduce((sum, line) => sum + line.cents, 0) }
}
`,
    'src/budget.js': `import { sumMinutes } from './totals.js'

const PRECISION = 1e6

export function budgetState(book, projectId) {
  const { budgetHours } = book.project(projectId)
  if (budgetHours === null) return { state: 'none', percent: null }
  const budget = Math.round(budgetHours * 60 * PRECISION)
  const used = sumMinutes(book.entries.filter(entry => entry.project === projectId)) * PRECISION
  const state = used > budget ? 'over' : used === budget ? 'used up' : 'open'
  return { state, percent: Math.floor((used * 100) / budget) }
}
`,
    'src/warnings.js': files['src/warnings.js']
      .replaceAll('groupHours', 'groupMinutes')
      .replace('MOST_HOURS = 10', 'MOST_MINUTES = 10 * 60')
      .replace(
        '([, hours]) => hours > MOST_HOURS',
        '([, minutes]) => minutes > MOST_MINUTES',
      )
      .replace('[key, hours]', '[key, minutes]')
      .replace('showHours(hours)', 'showHours(minutes)'),
    'src/merge.js': files['src/merge.js']
      .replace("import { round } from './duration.js'\n\n", '')
      .replace(
        'first.hours = round(first.hours + entry.hours)',
        'first.minutes += entry.minutes',
      ),
    'src/search.js': files['src/search.js'].replaceAll('.hours', '.minutes'),
    'src/storage.js': `import { hoursToMinutes } from './duration.js'

const VERSION = 2

export function save(book) {
  return JSON.stringify({ version: VERSION, entries: book.entries })
}

function upgrade({ hours, ...entry }) {
  return { ...entry, minutes: hoursToMinutes(hours) }
}

export function load(book, text) {
  const { version, entries } = JSON.parse(text)
  book.entries = version === VERSION ? entries : entries.map(upgrade)
  book.lastId = Math.max(0, ...entries.map(entry => entry.id))
}
`,
    'src/csv.js': String.raw`import { hoursToMinutes, showHours } from './duration.js'

const COLUMNS = ['id', 'person', 'project', 'day', 'hours', 'note', 'minutes']

export function writeCsv(book) {
  const lines = book.entries.map(entry => COLUMNS.map(name => (name === 'hours' ? showHours(entry.minutes) : entry[name])).join(','))
  return [COLUMNS.join(','), ...lines].join('\n') + '\n'
}

export function readCsv(book, text) {
  const [header, ...lines] = text.trim().split(/\r?\n/)
  const names = header.split(',')
  for (const line of lines) {
    const cells = line.split(',')
    const { person, project, day, hours, note, minutes } = Object.fromEntries(names.map((name, i) => [name, cells[i]]))
    const whole = minutes === undefined ? hoursToMinutes(Number(hours)) : Number(minutes)
    book.entries.push({ id: ++book.lastId, person, project, day, minutes: whole, note })
  }
  return lines.length
}
`,
  },
  wrong: [
    {
      name: 'rounds each entry on the invoice',
      edits: [
        {
          file: 'src/invoice.js',
          find: 'cents: Math.floor((minutes * project.hourCents + 30) / 60)',
          put: 'cents: book.entries.filter(entry => entry.project === id).reduce((sum, entry) => sum + Math.round((entry.minutes * project.hourCents) / 60), 0)',
        },
      ],
    },
    {
      name: 'loads old data without turning hours into minutes',
      edits: [
        {
          file: 'src/storage.js',
          find: 'version === VERSION ? entries : entries.map(upgrade)',
          put: 'entries',
        },
      ],
    },
  ],
}
