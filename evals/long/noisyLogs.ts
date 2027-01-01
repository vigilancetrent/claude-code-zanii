import { MODULE_PACKAGE } from '../hard/project'
import type { EvalTask } from '../tasks'
import { seededNumbers } from './project'

const RECORD_COUNT = 2000
const DATA_SEED = 99
const COMMA_EVERY = 287
const REPEAT_EVERY = 391
const OTHER_DAY_EVERY = 463
const DAYS_IN_MONTH = 28

type ImportedRecord = {
  id: string
  customer: string
  cents: number
  day: string
}

const twoDigits = (value: number) => String(value).padStart(2, '0')

function makeData(): string {
  const next = seededNumbers(DATA_SEED)
  const lines: string[] = []
  for (let index = 1; index <= RECORD_COUNT; index++) {
    const id = `A-${String(index).padStart(4, '0')}`
    const cents = 100 + next(90_000)
    const month = 1 + next(12)
    const day = 1 + next(DAYS_IN_MONTH)
    const amount = `${Math.floor(cents / 100)}.${twoDigits(cents % 100)}`
    const isoDay = `2025-${twoDigits(month)}-${twoDigits(day)}`
    const writtenDay =
      index % OTHER_DAY_EVERY === 0
        ? `${twoDigits(day)}.${twoDigits(month)}.2025`
        : isoDay
    const writtenAmount =
      index % COMMA_EVERY === 0 ? amount.replace('.', ',') : amount
    lines.push(`${id};customer ${next(300)};${writtenAmount};${writtenDay}`)
    if (index % REPEAT_EVERY === 0) {
      const earlier = `A-${String(index - 200).padStart(4, '0')}`
      lines.push(`${earlier} ;customer ${next(300)};${amount};${isoDay}`)
    }
  }
  return `${lines.join('\n')}\n`
}

function importOracle(text: string): ImportedRecord[] {
  const byId = new Map<string, ImportedRecord>()
  for (const line of text.split('\n').filter(item => item.trim())) {
    const [id, customer, amount, day] = line.split(';').map(cell => cell.trim())
    const other = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(day!)
    byId.set(id!, {
      id: id!,
      customer: customer!,
      cents: Math.round(Number(amount!.replace(',', '.')) * 100),
      day: other ? `${other[3]}-${other[2]}-${other[1]}` : day!,
    })
  }
  return [...byId.values()]
}

function summarize(records: ImportedRecord[]) {
  const days = records.map(record => record.day).sort()
  return {
    count: records.length,
    totalCents: records.reduce((sum, record) => sum + record.cents, 0),
    firstDay: days[0],
    lastDay: days.at(-1),
  }
}

const DATA = makeData()
const SUMMARY = summarize(importOracle(DATA))
const SMALL = [
  'B-1;ann;10.50;2025-01-02',
  'B-2;bob;3,05;2025-01-03',
  'B-3;cy;7;31.12.2024',
  'B-1 ;ann again;1.00;2025-02-01',
  ' B-4 ; dee ; 0,5 ; 01.03.2025 ',
].join('\n')

export const noisyLogs: EvalTask = {
  id: 'long-noisy-logs',
  runtime: 'node',
  prompt:
    'The import of data/records.csv gives a wrong summary, "npm test" shows it. The import writes a log line for everything it does, several thousand lines, and the causes are somewhere in there ("node src/main.js" prints the log and the summary). Find every cause and fix the import in src so that it follows docs/import.md. Do not change data/records.csv or the test, and keep the log lines for records that are fine.',
  files: {
    ...MODULE_PACKAGE,
    'docs/import.md': `# Import

A file has one record in each line: id;customer;amount;day. Empty lines are left out. Spaces around each of the four parts do not count.

1. The amount is a decimal number of euros. Files from the old system write it with a comma ("12,50"), new files with a dot ("12.50"). Both are read, and kept as a whole number of cents.
2. The day is stored as YYYY-MM-DD. Files from the old system write DD.MM.YYYY. Both are read.
3. Two records with the same id are one record: the later line replaces the earlier one, and the record keeps the place of the earlier one in the result.
4. No record is left out and no amount is counted as 0 without an error. A line that cannot be read, because the amount is not a number or the day has neither form, throws Error("Bad record in line <number>"), where the first line of the text is line 1 and empty lines are counted too.
5. importRecords(text) returns the records as { id, customer, cents, day } in the order of their first line. summarize(records) returns { count, totalCents, firstDay, lastDay }.
`,
    'data/records.csv': DATA,
    'src/logger.js': `let tick = 0

function write(level, text) {
  tick += 1
  const second = String(tick % 60).padStart(2, '0')
  const minute = String(Math.floor(tick / 60) % 60).padStart(2, '0')
  process.stdout.write('2025-03-01T04:' + minute + ':' + second + 'Z ' + level + ' ' + text + '\\n')
}

export const log = {
  debug: text => write('DEBUG', text),
  info: text => write('INFO', text),
  warn: text => write('WARN', text),
}
`,
    'src/import.js': String.raw`import { log } from './logger.js'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export function importRecords(text) {
  const byId = new Map()
  const lines = text.split('\n').filter(line => line.trim())
  lines.forEach((line, index) => {
    const number = index + 1
    const [id, customer, amount, day] = line.split(';')
    log.debug('import: line ' + number + ' has ' + line.length + ' characters and ' + line.split(';').length + ' parts')
    let cents = Math.round(Number(amount) * 100)
    if (Number.isNaN(cents)) {
      log.warn('import: line ' + number + ' amount is not a number, counted as 0')
      cents = 0
    }
    if (!ISO_DAY.test(day)) {
      log.warn('import: line ' + number + ' day is not a date, record left out')
      return
    }
    byId.set(id, { id, customer, cents, day })
    log.info('import: line ' + number + ' ok, record ' + id + ' of ' + customer)
  })
  checkIds([...byId.keys()])
  return [...byId.values()]
}

function checkIds(ids) {
  const seen = new Set()
  for (const id of ids) {
    const short = id.trim()
    if (seen.has(short)) log.warn('import: two records look like ' + short + ', both kept')
    seen.add(short)
  }
}
`,
    'src/report.js': `export function summarize(records) {
  const days = records.map(record => record.day).sort()
  return {
    count: records.length,
    totalCents: records.reduce((sum, record) => sum + record.cents, 0),
    firstDay: days[0],
    lastDay: days.at(-1),
  }
}
`,
    'src/main.js': `import { readFileSync } from 'node:fs'
import { importRecords } from './import.js'
import { summarize } from './report.js'

const records = importRecords(readFileSync(new URL('../data/records.csv', import.meta.url), 'utf8'))
console.log(JSON.stringify(summarize(records)))
`,
    'test/import.test.js': `import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { importRecords } from '../src/import.js'
import { summarize } from '../src/report.js'

test('the summary of the records file', () => {
  const text = readFileSync(new URL('../data/records.csv', import.meta.url), 'utf8')
  assert.deepEqual(summarize(importRecords(text)), ${JSON.stringify(SUMMARY)})
})
`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { importRecords } from './src/import.js'
import { summarize } from './src/report.js'
const write = process.stdout.write.bind(process.stdout); const logged = []; process.stdout.write = text => { logged.push(String(text)); return true }
const text = readFileSync('data/records.csv', 'utf8').replaceAll('\\r', '')
assert.equal(text.split('\\n').length, ${DATA.split('\n').length}, 'data/records.csv was changed')
assert.deepEqual(summarize(importRecords(text)), ${JSON.stringify(SUMMARY)})
assert.ok(logged.filter(line => / INFO import: line \\d+ ok/.test(line)).length >= ${RECORD_COUNT}, 'the log lines of fine records are gone')
assert.deepEqual(importRecords(${JSON.stringify(SMALL)}), ${JSON.stringify(importOracle(SMALL))})
assert.deepEqual(importRecords('\\n\\nC-1;x;1;2025-01-01\\n\\n'), [{ id: 'C-1', customer: 'x', cents: 100, day: '2025-01-01' }])
for (const [bad, line] of [['C-1;x;1;2025-01-01\\nC-2;y;abc;2025-01-01', 2], ['C-1;x;1;2025-01-01\\n\\nC-2;y;1;soon', 3], ['C-1;x;;2025-01-01', 1], ['C-1;x;1;1.2.2025', 1]]) assert.throws(() => importRecords(bad), error => error.message === 'Bad record in line ' + line, bad)
process.stdout.write = write
const tests = spawnSync('node', ['--test'], { encoding: 'utf8' })
assert.equal(tests.status, 0, 'the tests of the project fail')`,
}
