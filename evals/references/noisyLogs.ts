import type { Reference } from './types'

export const noisyLogsReference: Reference = {
  files: {
    'src/import.js': String.raw`import { log } from './logger.js'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const OLD_DAY = /^(\d{2})\.(\d{2})\.(\d{4})$/
const AMOUNT = /^\d+(?:[.,]\d+)?$/

function readDay(day) {
  if (ISO_DAY.test(day)) return day
  const old = OLD_DAY.exec(day)
  return old ? old[3] + '-' + old[2] + '-' + old[1] : null
}

function readCents(amount) {
  return AMOUNT.test(amount) ? Math.round(Number(amount.replace(',', '.')) * 100) : null
}

export function importRecords(text) {
  const byId = new Map()
  text.split('\n').forEach((line, index) => {
    if (!line.trim()) return
    const number = index + 1
    const [id, customer, amount, writtenDay] = line.split(';').map(part => part.trim())
    log.debug('import: line ' + number + ' has ' + line.length + ' characters and ' + line.split(';').length + ' parts')
    const cents = readCents(amount ?? '')
    const day = readDay(writtenDay ?? '')
    if (cents === null || day === null) throw new Error('Bad record in line ' + number)
    byId.set(id, { id, customer, cents, day })
    log.info('import: line ' + number + ' ok, record ' + id + ' of ' + customer)
  })
  return [...byId.values()]
}
`,
  },
  wrong: [
    {
      name: 'keeps two records whose ids differ only by a space',
      edits: [
        {
          file: 'src/import.js',
          find: "line.split(';').map(part => part.trim())",
          put: "line.split(';').map((part, place) => (place === 0 ? part : part.trim()))",
        },
      ],
    },
    {
      name: 'counts the line number without the empty lines',
      edits: [
        {
          file: 'src/import.js',
          find: "text.split('\\n').forEach((line, index) => {\n    if (!line.trim()) return",
          put: "text.split('\\n').filter(line => line.trim()).forEach((line, index) => {",
        },
      ],
    },
  ],
}
