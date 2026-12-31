import type { Reference } from './types'

export const storeMigrationReference: Reference = {
  files: {
    'src/fields.js': String.raw`const LAST_CENT_DIGITS = 2

export function customerNumber(id) {
  if (Number.isSafeInteger(id) && id > 0) return id
  const digits = typeof id === 'string' ? /^c-(\d{6,})$/.exec(id)?.[1] : undefined
  return digits && Number(digits) > 0 ? Number(digits) : null
}

export const customerId = number => 'c-' + String(number).padStart(6, '0')

export function realDate(year, month, day) {
  const text = [year, month, day].join('-')
  const date = new Date(text + 'T00:00:00Z')
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : null
}

export function oldDate(text) {
  const match = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text)
  return match ? realDate(match[3], match[2], match[1]) : null
}

export function newDate(text) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text)
  return match ? realDate(match[1], match[2], match[3]) : null
}

export function toCents(total) {
  const text = typeof total === 'number' ? String(total).replace('.', ',') : total
  const match = typeof text === 'string' ? /^(-?)(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(text) : null
  if (!match) return null
  const cents = Number(match[2].replaceAll('.', '') + (match[3] ?? '').padEnd(LAST_CENT_DIGITS, '0'))
  return match[1] && cents ? -cents : cents
}

export function cleanPhones(phones) {
  const cleaned = phones.map(phone => {
    const text = String(phone ?? '').trim()
    return ((text.startsWith('+') ? '+' : '') + text.replace(/\D/g, '')).replace(/^00/, '+')
  })
  return [...new Set(cleaned.filter(phone => /\d/.test(phone)))]
}
`,
    'src/rows.js': String.raw`import { cleanPhones, customerId, customerNumber, newDate, oldDate, toCents } from './fields.js'

const STATUSES = ['paid', 'open', 'refunded']

class Rejection extends Error {}

function reject(reason) {
  throw new Rejection(reason)
}

export function readRows(file, text, convert, rejected) {
  const rows = []
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue
    try {
      rows.push(convert(parseObject(line)))
    } catch (error) {
      if (!(error instanceof Rejection)) throw error
      rejected.push({ file, line: index + 1, reason: error.message, text: line.replace(/\r$/, '') })
    }
  }
  return rows
}

function parseObject(line) {
  let value = null
  try {
    value = JSON.parse(line)
  } catch {
    reject('not json')
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : reject('not json')
}

function splitName(name) {
  const comma = name.indexOf(',')
  return comma < 0 ? { first: '', last: name.trim() } : { first: name.slice(comma + 1).trim(), last: name.slice(0, comma).trim() }
}

export function customerConverter() {
  const seen = new Set()
  return row => {
    const number = customerNumber(row.id) ?? reject('bad id')
    if (seen.has(number)) reject('duplicate id')
    const isOld = Object.hasOwn(row, 'name')
    const created = (isOld ? oldDate(row.created) : newDate(row.created)) ?? reject('bad date')
    const { first, last } = isOld ? splitName(String(row.name)) : { first: String(row.first ?? '').trim(), last: String(row.last ?? '').trim() }
    seen.add(number)
    const email = String(row.email ?? '').trim().toLowerCase() || null
    return { number, first, last, email, phones: cleanPhones(isOld ? [row.phone] : (row.phones ?? [])), created }
  }
}

export function mergeCustomers(customers) {
  const kept = []
  const targets = new Map()
  const byEmail = new Map()
  for (const customer of [...customers].sort((a, b) => a.number - b.number)) {
    const target = customer.email === null ? undefined : byEmail.get(customer.email)
    targets.set(customer.number, target?.number ?? customer.number)
    if (target) {
      target.phones = [...new Set([...target.phones, ...customer.phones])]
      continue
    }
    kept.push(customer)
    byEmail.set(customer.email, customer)
  }
  const rows = kept.map(({ number, first, last, email, phones, created }) => ({ id: customerId(number), first, last, email, phones, created }))
  return { rows, targets }
}

export function orderConverter(targets) {
  const seen = new Set()
  return row => {
    if (typeof row.id !== 'string' || !row.id) reject('bad id')
    if (seen.has(row.id)) reject('duplicate id')
    const target = targets.get(customerNumber(row.customer)) ?? reject('unknown customer')
    const isOld = Object.hasOwn(row, 'total')
    const cents = isOld ? toCents(row.total) : row.cents
    if (!Number.isSafeInteger(cents)) reject('bad amount')
    const status = isOld ? (row.paid === true ? 'paid' : 'open') : row.status
    if (!STATUSES.includes(status)) reject('bad status')
    const date = (isOld ? oldDate(row.date) : newDate(row.date)) ?? reject('bad date')
    seen.add(row.id)
    return { id: row.id, customer: customerId(target), cents, status, date }
  }
}
`,
    'src/migrate.js': String.raw`import { customerConverter, mergeCustomers, orderConverter, readRows } from './rows.js'

const VERSION = 4
const CUSTOMERS = 'customers.jsonl'
const ORDERS = 'orders.jsonl'
const REJECTED = 'rejected.jsonl'
const VERSION_FILE = 'version.json'
const SOURCES = [CUSTOMERS, ORDERS, VERSION_FILE]
const READY = 'backup/ready'
const TEMPORARY = 'migration.tmp'

const toLines = rows => rows.map(row => JSON.stringify(row) + '\n').join('')

function isMigrated(disk) {
  if (!disk.list().includes(VERSION_FILE)) return false
  try {
    return JSON.parse(disk.read(VERSION_FILE)).version === VERSION
  } catch (error) {
    if (error instanceof SyntaxError) return false
    throw error
  }
}

function replace(disk, name, text) {
  disk.write(TEMPORARY, text)
  disk.rename(TEMPORARY, name)
}

function backUp(disk) {
  if (disk.list().includes(READY)) return
  for (const name of SOURCES) if (disk.list().includes(name)) replace(disk, 'backup/' + name, disk.read(name))
  replace(disk, READY, JSON.stringify({ version: VERSION }) + '\n')
}

export function migrate(disk) {
  if (isMigrated(disk)) return
  backUp(disk)
  const present = disk.list()
  const readBackup = name => (present.includes('backup/' + name) ? disk.read('backup/' + name) : '')
  const rejected = []
  const { rows, targets } = mergeCustomers(readRows(CUSTOMERS, readBackup(CUSTOMERS), customerConverter(), rejected))
  const orders = readRows(ORDERS, readBackup(ORDERS), orderConverter(targets), rejected)
  replace(disk, CUSTOMERS, toLines(rows))
  replace(disk, ORDERS, toLines(orders))
  if (rejected.length) replace(disk, REJECTED, toLines(rejected))
  disk.rename(READY, VERSION_FILE)
}
`,
  },
  wrong: [
    {
      name: 'copies the backup again after a power failure, over the original data',
      edits: [
        {
          file: 'src/migrate.js',
          find: '  if (disk.list().includes(READY)) return\n',
          put: '',
        },
      ],
    },
    {
      name: 'writes straight into the files',
      edits: [
        {
          file: 'src/migrate.js',
          find: '  disk.write(TEMPORARY, text)\n  disk.rename(TEMPORARY, name)',
          put: '  disk.write(name, text)',
        },
      ],
    },
  ],
}
