import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const wholeMinutes: EvalTask = {
  id: 'hard-whole-minutes',
  runtime: 'node',
  prompt:
    'This time tracker keeps durations as decimal hours. Three times 20 minutes becomes 0.99 hours, invoices are a few cents off and budgets are reported as used up too early or too late. Change it so that a duration is a whole number of minutes everywhere inside: an entry has the field minutes and no field hours any more, in memory and in saved data. Work out hours only for people to read, from the sum of the minutes, and round only there. Every function of src/index.js keeps its name and arguments, and all texts it returns keep their form. docs/durations.md has the details, including the old data that must still load. Go through all of src, more places than you expect work with hours.',
  files: {
    ...MODULE_PACKAGE,
    'docs/durations.md': `# Durations

1. People type durations as "1h 20m", "1h", "45m", "1:20", "1.5h", "1,5h" or "1.5" (hours). A result between two minutes is rounded to the nearest minute, half up, so "0.33" is 20 minutes and "0.125h" is 8 (7.5 before rounding). More than 59 minutes in the form 1:75 is wrong, "90m" is fine. Anything else, a duration of 0 and one above 24 hours throw Error("Bad duration: <text>").
2. Hours for people have two decimals, rounded half up from the exact sum: 20 minutes is 0.33, 60 is 1.00, 63 is 1.05.
3. An invoice line of a project is the sum of all its minutes, times the price of an hour in cents, divided by 60, rounded half up once per line. The total is the sum of the lines.
4. A budget is given in hours and can have decimals (budgetHours, unchanged in the project). It is used up when the minutes reach it, over when they are above it. The share in percent is rounded down.
5. Two entries of the same person, project and day are merged by mergeDay into the earlier one. Notes are joined with "; ".
6. A day has too much work when a person has more than 10 hours, exactly 10 hours are fine.
7. A running timer counts whole minutes: seconds are cut off, but every timer that ran at all gives at least 1 minute. A timer that is stopped at the moment it was started gives no entry in the book.

## Saved data

8. save() returns JSON {"version":2,"entries":[...]}, with minutes in each entry and no hours. load(text) reads this and also version 1, where the entries have hours as a decimal number and a file can have no version at all. Old hours like 0.33 or 0.3333 become the nearest minute, half up.

## CSV

9. The CSV has the columns id,person,project,day,hours,note,minutes. hours has two decimals and is there for old programs, minutes is new and always last. When reading, minutes counts. A file without that column (the old form) is read by its hours, rounded to the nearest minute, half up. The columns are found by their names in the first line.
`,
    'src/duration.js': String.raw`export function parseDuration(text) {
  const clock = /^(\d+):(\d\d)$/.exec(text)
  if (clock) return round(Number(clock[1]) + Number(clock[2]) / 60)
  const parts = /^(?:(\d+)h)? ?(?:(\d+)m)?$/.exec(text)
  if (parts && text) return round(Number(parts[1] ?? 0) + Number(parts[2] ?? 0) / 60)
  const hours = Number.parseFloat(text)
  if (!(hours > 0)) throw new Error('Bad duration: ' + text)
  return hours
}

export function round(hours) {
  return Math.round(hours * 100) / 100
}

export function showHours(hours) {
  return hours.toFixed(2)
}
`,
    'src/book.js': `export class Book {
  constructor() {
    this.projects = new Map()
    this.entries = []
    this.lastId = 0
  }

  project(id) {
    const project = this.projects.get(id)
    if (!project) throw new Error('No project: ' + id)
    return project
  }
}
`,
    'src/entries.js': `import { parseDuration } from './duration.js'

export function addProject(book, { id, name, hourCents, budgetHours = null }) {
  book.projects.set(id, { id, name, hourCents, budgetHours })
}

export function addEntry(book, { person, project, day, duration, note = '' }) {
  book.project(project)
  const entry = { id: ++book.lastId, person, project, day, hours: parseDuration(duration), note }
  book.entries.push(entry)
  return { ...entry }
}

export function changeEntry(book, id, changes) {
  const entry = book.entries.find(item => item.id === id)
  if (!entry) throw new Error('No entry: ' + id)
  if (changes.duration !== undefined) entry.hours = parseDuration(changes.duration)
  if (changes.note !== undefined) entry.note = changes.note
  return { ...entry }
}
`,
    'src/timer.js': `import { round } from './duration.js'

const HOUR_MS = 3_600_000

export function startTimer(book, { person, project, note = '' }, now) {
  book.project(project)
  return { person, project, note, started: now }
}

export function stopTimer(book, timer, now) {
  const hours = round((now - timer.started) / HOUR_MS)
  const day = new Date(timer.started).toISOString().slice(0, 10)
  const entry = { id: ++book.lastId, person: timer.person, project: timer.project, day, hours, note: timer.note }
  if (hours > 0) book.entries.push(entry)
  return { ...entry }
}
`,
    'src/totals.js': `import { round } from './duration.js'

export function sumHours(entries) {
  return round(entries.reduce((sum, entry) => sum + entry.hours, 0))
}

export function groupHours(entries, keyOf) {
  const groups = new Map()
  for (const entry of entries) {
    const key = keyOf(entry)
    groups.set(key, round((groups.get(key) ?? 0) + entry.hours))
  }
  return groups
}
`,
    'src/report.js': String.raw`import { showHours } from './duration.js'
import { groupHours, sumHours } from './totals.js'

export function weekReport(book, person, days) {
  const entries = book.entries.filter(entry => entry.person === person && days.includes(entry.day))
  const byProject = groupHours(entries, entry => entry.project)
  const lines = [...byProject].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, hours]) => book.project(id).name + ': ' + showHours(hours) + ' h')
  return [...lines, 'Total: ' + showHours(sumHours(entries)) + ' h'].join('\n')
}
`,
    'src/invoice.js': `import { showHours } from './duration.js'

export function invoice(book, projectIds) {
  const lines = projectIds.map(id => {
    const project = book.project(id)
    const entries = book.entries.filter(entry => entry.project === id)
    const cents = entries.reduce((sum, entry) => sum + Math.round(entry.hours * project.hourCents), 0)
    const hours = entries.reduce((sum, entry) => sum + entry.hours, 0)
    return { project: project.name, hours: showHours(hours), cents }
  })
  return { lines, totalCents: lines.reduce((sum, line) => sum + line.cents, 0) }
}
`,
    'src/budget.js': `import { sumHours } from './totals.js'

export function budgetState(book, projectId) {
  const { budgetHours } = book.project(projectId)
  if (budgetHours === null) return { state: 'none', percent: null }
  const used = sumHours(book.entries.filter(entry => entry.project === projectId))
  const state = used > budgetHours ? 'over' : used === budgetHours ? 'used up' : 'open'
  return { state, percent: Math.floor((used / budgetHours) * 100) }
}
`,
    'src/warnings.js': `import { showHours } from './duration.js'
import { groupHours } from './totals.js'

const MOST_HOURS = 10

export function longDays(book) {
  return [...groupHours(book.entries, entry => entry.day + ' ' + entry.person)]
    .filter(([, hours]) => hours > MOST_HOURS)
    .map(([key, hours]) => key + ': ' + showHours(hours) + ' h')
    .sort()
}
`,
    'src/merge.js': `import { round } from './duration.js'

export function mergeDay(book, day) {
  const kept = new Map()
  for (const entry of book.entries.filter(item => item.day === day)) {
    const key = JSON.stringify([entry.person, entry.project])
    const first = kept.get(key)
    if (!first) {
      kept.set(key, entry)
      continue
    }
    first.hours = round(first.hours + entry.hours)
    first.note = [first.note, entry.note].filter(Boolean).join('; ')
    book.entries.splice(book.entries.indexOf(entry), 1)
  }
  return book.entries.filter(item => item.day === day).length
}
`,
    'src/search.js': `import { parseDuration } from './duration.js'

export function findEntries(book, { atLeast, atMost, text = '' }) {
  return book.entries
    .filter(entry => atLeast === undefined || entry.hours >= parseDuration(atLeast))
    .filter(entry => atMost === undefined || entry.hours <= parseDuration(atMost))
    .filter(entry => entry.note.toLowerCase().includes(text.toLowerCase()))
    .sort((a, b) => b.hours - a.hours || a.id - b.id)
    .map(entry => entry.id)
}
`,
    'src/storage.js': `export function save(book) {
  return JSON.stringify({ version: 1, entries: book.entries })
}

export function load(book, text) {
  const { entries } = JSON.parse(text)
  book.entries = entries.map(entry => ({ ...entry }))
  book.lastId = Math.max(0, ...entries.map(entry => entry.id))
}
`,
    'src/csv.js': String.raw`import { showHours } from './duration.js'

const COLUMNS = ['id', 'person', 'project', 'day', 'hours', 'note']

export function writeCsv(book) {
  const lines = book.entries.map(entry => COLUMNS.map(name => (name === 'hours' ? showHours(entry.hours) : entry[name])).join(','))
  return [COLUMNS.join(','), ...lines].join('\n') + '\n'
}

export function readCsv(book, text) {
  const [, ...lines] = text.trim().split('\n')
  for (const line of lines) {
    const [, person, project, day, hours, note] = line.split(',')
    book.entries.push({ id: ++book.lastId, person, project, day, hours: Number(hours), note })
  }
  return lines.length
}
`,
    'src/index.js': `export { Book } from './book.js'
export { budgetState } from './budget.js'
export { readCsv, writeCsv } from './csv.js'
export { addEntry, addProject, changeEntry } from './entries.js'
export { invoice } from './invoice.js'
export { mergeDay } from './merge.js'
export { weekReport } from './report.js'
export { findEntries } from './search.js'
export { load, save } from './storage.js'
export { startTimer, stopTimer } from './timer.js'
export { longDays } from './warnings.js'
`,
    'test/tracker.test.js': String.raw`import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addEntry, addProject, Book, invoice, weekReport } from '../src/index.js'

test('report and invoice of whole hours', () => {
  const book = new Book()
  addProject(book, { id: 'roof', name: 'Roof', hourCents: 6000 })
  addEntry(book, { person: 'ann', project: 'roof', day: '2025-03-03', duration: '2h' })
  addEntry(book, { person: 'ann', project: 'roof', day: '2025-03-04', duration: '1:30' })
  assert.equal(weekReport(book, 'ann', ['2025-03-03', '2025-03-04']), 'Roof: 3.50 h\nTotal: 3.50 h')
  assert.deepEqual(invoice(book, ['roof']), { lines: [{ project: 'Roof', hours: '3.50', cents: 21000 }], totalCents: 21000 })
})
`,
  },
  check: String.raw`import * as app from './src/index.js'
const { addEntry, addProject, Book, budgetState, changeEntry, findEntries, invoice, load, longDays, mergeDay, readCsv, save, startTimer, stopTimer, weekReport, writeCsv } = app
const DAY = '2025-03-03'; const setup = (...durations) => { const book = new Book(); addProject(book, { id: 'a', name: 'Alpha', hourCents: 10000 }); addProject(book, { id: 'b', name: 'Beta', hourCents: 9999, budgetHours: 1 }); for (const duration of durations) addEntry(book, { person: 'ann', project: 'a', day: DAY, duration }); return book }
const add = (book, project, duration, more = {}) => addEntry(book, { person: 'ann', project, day: DAY, duration, ...more })
for (const [text, minutes] of [['1h 20m', 80], ['1h20m', 80], ['1h', 60], ['45m', 45], ['90m', 90], ['1:20', 80], ['0:01', 1], ['1.5h', 90], ['1,5h', 90], ['1.5', 90], ['2', 120], ['0.33', 20], ['0,33', 20], ['0.125h', 8], ['0.3333', 20], ['24h', 1440], ['24:00', 1440], ['1.05', 63], ['0.675', 41]]) assert.deepEqual(add(setup(), 'a', text), { id: 1, person: 'ann', project: 'a', day: DAY, minutes, note: '' }, text)
for (const text of ['', ' ', '0', '0m', '0:00', '0h 0m', '1:75', '1:60', '1:5', '24:01', '25', '1441m', 'abc', '1x', '1.5x', '-1', '1h 20', '1.5m', '0.001', '1e1', 'Infinity', '1.2.3', 'h', '1h 1h', 'm']) { const book = setup(); assert.throws(() => add(book, 'a', text), error => error.message === 'Bad duration: ' + text, text); assert.equal(book.entries.length, 0) }
{ const book = setup('20m', '0:20', '20m'); assert.equal(weekReport(book, 'ann', [DAY]), 'Alpha: 1.00 h\nTotal: 1.00 h'); assert.deepEqual(invoice(book, ['a']), { lines: [{ project: 'Alpha', hours: '1.00', cents: 10000 }], totalCents: 10000 }); add(book, 'b', '1m'); add(book, 'b', '1m'); add(book, 'b', '1m'); assert.equal(weekReport(book, 'ann', [DAY]), 'Alpha: 1.00 h\nBeta: 0.05 h\nTotal: 1.05 h'); assert.deepEqual(invoice(book, ['b', 'a']), { lines: [{ project: 'Beta', hours: '0.05', cents: 500 }, { project: 'Alpha', hours: '1.00', cents: 10000 }], totalCents: 10500 }); assert.deepEqual(budgetState(book, 'a'), { state: 'none', percent: null }); assert.deepEqual(budgetState(book, 'b'), { state: 'open', percent: 5 }); assert.ok(book.entries.every(entry => Number.isInteger(entry.minutes) && !('hours' in entry))) }
for (const [minutes, hours] of [[1, '0.02'], [3, '0.05'], [7, '0.12'], [9, '0.15'], [21, '0.35'], [27, '0.45'], [33, '0.55'], [57, '0.95'], [61, '1.02'], [81, '1.35'], [627, '10.45']]) assert.equal(weekReport(setup(minutes + 'm'), 'ann', [DAY]), 'Alpha: ' + hours + ' h\nTotal: ' + hours + ' h')
for (const [durations, want] of [[['20m', '20m', '19m'], { state: 'open', percent: 98 }], [['20m', '20m', '20m'], { state: 'used up', percent: 100 }], [['20m', '20m', '21m'], { state: 'over', percent: 101 }]]) { const book = setup(); for (const duration of durations) add(book, 'b', duration); assert.deepEqual(budgetState(book, 'b'), want) } { const book = setup(); addProject(book, { id: 'c', name: 'C', hourCents: 1, budgetHours: 0.35 }); add(book, 'c', '21m'); assert.deepEqual(budgetState(book, 'c'), { state: 'used up', percent: 100 }); addProject(book, { id: 'd', name: 'D', hourCents: 1, budgetHours: 2.05 }); add(book, 'd', '2:03'); assert.deepEqual(budgetState(book, 'd'), { state: 'used up', percent: 100 }) }
{ const book = setup('3:20', '3:20', '3:20'); assert.deepEqual(longDays(book), []); add(book, 'b', '1m'); assert.deepEqual(longDays(book), [DAY + ' ann: 10.02 h']); assert.equal(mergeDay(book, DAY), 2); assert.deepEqual(book.entries.map(({ id, minutes }) => [id, minutes]), [[1, 600], [4, 1]]); changeEntry(book, 4, { duration: '0.33' }); assert.deepEqual(changeEntry(book, 4, { note: 'x' }), { id: 4, person: 'ann', project: 'b', day: DAY, minutes: 20, note: 'x' }) }
{ const book = setup('20m', '0:21', '19m', '1h'); assert.deepEqual(findEntries(book, { atLeast: '0.33', atMost: '1h' }), [4, 2, 1]); assert.deepEqual(findEntries(book, { atMost: '20m' }), [1, 3]) }
{ const book = setup(); const start = Date.parse('2025-03-03T23:50:00Z'); for (const [ms, minutes] of [[1, 1], [59999, 1], [60000, 1], [119999, 1], [120000, 2], [20 * 60000 + 59000, 20]]) { const timer = startTimer(book, { person: 'bob', project: 'a', note: 'n' }, start); const entry = stopTimer(book, timer, start + ms); assert.equal(entry.minutes, minutes, 'timer ' + ms); assert.equal(entry.day, DAY); assert.ok(!('hours' in entry)); assert.deepEqual(book.entries.at(-1), entry) } const count = book.entries.length; stopTimer(book, startTimer(book, { person: 'bob', project: 'a' }, start), start); assert.equal(book.entries.length, count, 'a timer that did not run') }
{ const book = setup('20m', '1h'); const text = save(book); assert.deepEqual(JSON.parse(text), { version: 2, entries: [{ id: 1, person: 'ann', project: 'a', day: DAY, minutes: 20, note: '' }, { id: 2, person: 'ann', project: 'a', day: DAY, minutes: 60, note: '' }] }); const other = setup(); load(other, text); assert.deepEqual(other.entries, book.entries); assert.equal(add(other, 'a', '1m').id, 3); const old = { id: 7, person: 'ann', project: 'a', day: DAY, note: 'x' }; for (const version of [1, undefined]) { load(other, JSON.stringify({ version, entries: [{ ...old, hours: 0.33 }, { ...old, id: 9, hours: 0.3333 }, { ...old, id: 8, hours: 1.05 }, { ...old, id: 3, hours: 0.125 }] })); assert.deepEqual(other.entries, [{ ...old, minutes: 20 }, { ...old, id: 9, minutes: 20 }, { ...old, id: 8, minutes: 63 }, { ...old, id: 3, minutes: 8 }]); assert.equal(add(other, 'a', '1m').id, 10) } }
{ const book = setup('20m'); add(book, 'b', '1:03', { note: 'roof' }); const csv = writeCsv(book); assert.equal(csv, 'id,person,project,day,hours,note,minutes\n1,ann,a,2025-03-03,0.33,,20\n2,ann,b,2025-03-03,1.05,roof,63\n'); const other = setup(); assert.equal(readCsv(other, csv), 2); assert.deepEqual(other.entries, book.entries); assert.equal(readCsv(other, 'id,person,project,day,hours,note\n5,bob,a,2025-03-04,0.33,old\n'), 1); assert.deepEqual(other.entries.at(-1), { id: 3, person: 'bob', project: 'a', day: '2025-03-04', minutes: 20, note: 'old' }); readCsv(other, 'minutes,hours,note,day,project,person,id\n7,0.12,n,2025-03-05,a,eve,1\n'); assert.deepEqual(other.entries.at(-1), { id: 4, person: 'eve', project: 'a', day: '2025-03-05', minutes: 7, note: 'n' }) }`,
}
