import type { Reference } from './types'

export const zoneScheduleReference: Reference = {
  files: {
    'src/rule.js': String.raw`const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const FIELDS = [
  { name: 'minutes', min: 0, max: 59 },
  { name: 'hours', min: 0, max: 23 },
  { name: 'days', min: 1, max: 31, hasLast: true },
  { name: 'months', min: 1, max: 12, words: MONTHS },
  { name: 'weekdays', min: 0, max: 7, words: WEEKDAYS, wraps: true },
]
const PART = /^(?:(\*)|([a-z]+|\d+)(?:-([a-z]+|\d+))?)(?:\/(\d+))?$/i
export const LAST_DAY = 'L'

function toNumber(text, { min, max, words = [] }) {
  const word = words.indexOf(text.toUpperCase())
  const number = word >= 0 ? word + min : /^\d+$/.test(text) ? Number(text) : Number.NaN
  return number >= min && number <= max ? number : null
}

function valuesOf(part, field) {
  if (field.hasLast && part.toUpperCase() === LAST_DAY) return [LAST_DAY]
  const [, star, first, last, stepText] = PART.exec(part) ?? []
  if (!star && !first) return null
  const step = Number(stepText ?? 1)
  const from = star ? field.min : toNumber(first, field)
  let to = star ? (field.wraps ? 6 : field.max) : toNumber(last ?? first, field)
  if (from === null || to === null || step < 1) return null
  if (stepText && !star && !last) return null
  if (to < from) {
    if (!field.wraps) return null
    to += 7
  }
  const values = []
  for (let value = from; value <= to; value += step) values.push(field.wraps ? value % 7 : value)
  return values
}

export function parseRule(rule) {
  const texts = rule.trim().split(/ +/)
  if (texts.length !== FIELDS.length) throw new Error('Bad rule: ' + rule)
  const parsed = { everyHour: texts[1].startsWith('*') }
  for (const [index, field] of FIELDS.entries()) {
    const values = texts[index].split(',').map(part => valuesOf(part, field))
    if (values.includes(null)) throw new Error('Bad rule: ' + texts[index])
    parsed[field.name] = new Set(values.flat())
  }
  return parsed
}
`,
    'src/zone.js': `const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

export class Zone {
  constructor(name) {
    try {
      if (!name) throw new Error('empty')
      this.format = new Intl.DateTimeFormat('en-US', {
        timeZone: name,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
    } catch {
      throw new Error('Bad zone: ' + name)
    }
  }

  offsetAt(moment) {
    const parts = Object.fromEntries(this.format.formatToParts(moment).map(({ type, value }) => [type, Number(value)]))
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - moment
  }

  momentsOf(local) {
    const offsets = new Set([this.offsetAt(local - DAY_MS), this.offsetAt(local + DAY_MS)])
    return [...offsets]
      .map(offset => local - offset)
      .filter(moment => moment + this.offsetAt(moment) === local)
      .sort((a, b) => a - b)
  }

  momentAfterGap(local) {
    let before = local - DAY_MS
    let after = local + DAY_MS
    const offset = this.offsetAt(before)
    while (after - before > MINUTE_MS) {
      const middle = before + Math.floor((after - before) / MINUTE_MS / 2) * MINUTE_MS
      if (this.offsetAt(middle) === offset) before = middle
      else after = middle
    }
    return after
  }
}
`,
    'src/schedule.js': `import { LAST_DAY, parseRule } from './rule.js'
import { Zone } from './zone.js'

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
const SEARCH_YEARS = 30

function fitsDay(rule, day) {
  const date = new Date(day)
  const isLast = new Date(day + DAY_MS).getUTCDate() === 1
  return (
    rule.months.has(date.getUTCMonth() + 1) &&
    rule.weekdays.has(date.getUTCDay()) &&
    (rule.days.has(date.getUTCDate()) || (isLast && rule.days.has(LAST_DAY)))
  )
}

function momentsOfDay(rule, zone, day) {
  const moments = new Set()
  for (const hour of rule.hours) {
    for (const minute of rule.minutes) {
      const local = day + (hour * 60 + minute) * MINUTE_MS
      const found = zone.momentsOf(local)
      if (rule.everyHour) for (const moment of found) moments.add(moment)
      else moments.add(found[0] ?? zone.momentAfterGap(local))
    }
  }
  return [...moments].sort((a, b) => a - b)
}

export function nextRuns(ruleText, zoneName, after, count) {
  const rule = parseRule(ruleText)
  const zone = new Zone(zoneName)
  const start = Date.parse(after)
  const end = new Date(start)
  end.setUTCFullYear(end.getUTCFullYear() + SEARCH_YEARS)
  const runs = []
  let day = Math.floor(start / DAY_MS) * DAY_MS - DAY_MS
  for (; day <= end.getTime() + DAY_MS && runs.length < count; day += DAY_MS) {
    if (!fitsDay(rule, day)) continue
    for (const moment of momentsOfDay(rule, zone, day)) {
      if (moment > Math.max(start, runs.at(-1) ?? start) && moment <= end.getTime()) runs.push(moment)
    }
  }
  return runs.slice(0, count).map(moment => new Date(moment).toISOString().replace('.000Z', 'Z'))
}
`,
  },
  wrong: [
    {
      name: 'runs twice when the clock is set back, for every rule',
      edits: [
        {
          file: 'src/schedule.js',
          find: 'if (rule.everyHour) for',
          put: 'if (rule.everyHour || found.length) for',
        },
      ],
    },
    {
      name: 'joins day of the month and day of the week with or, like cron',
      edits: [
        {
          file: 'src/schedule.js',
          find: 'rule.weekdays.has(date.getUTCDay()) &&\n    (rule.days',
          put: '((rule.days.size < 31 && rule.weekdays.size < 7 && rule.weekdays.has(date.getUTCDay())) ||\n    (rule.weekdays.has(date.getUTCDay()) || rule.days.size < 31) && (rule.days',
        },
        {
          file: 'src/schedule.js',
          find: 'rule.days.has(LAST_DAY)))\n',
          put: 'rule.days.has(LAST_DAY))))\n',
        },
      ],
    },
  ],
}
