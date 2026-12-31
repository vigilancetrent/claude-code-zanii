import type { Reference } from './types'

export const shiftPayReference: Reference = {
  files: {
    'src/time.js': `const MINUTE_MS = 60_000
export const DAY_MINUTES = 1440
const QUARTER = 15
const DAYS_FROM_MONDAY_TO_EPOCH = 3

export const toMinute = text => Date.parse(text + ':00Z') / MINUTE_MS
export const dayOf = minute => Math.floor(minute / DAY_MINUTES)
export const dayText = day => new Date(day * DAY_MINUTES * MINUTE_MS).toISOString().slice(0, 10)
export const weekdayFromMonday = day => (day + DAYS_FROM_MONDAY_TO_EPOCH) % 7
export const quarterAfter = minute => Math.ceil(minute / QUARTER) * QUARTER
export const quarterBefore = minute => Math.floor(minute / QUARTER) * QUARTER
`,
    'src/shifts.js': `import { quarterAfter, quarterBefore, toMinute } from './time.js'

function breakLength(length, taken) {
  const least = length > 540 ? 45 : length > 360 ? 30 : 0
  return Math.min(Math.max(least, taken), length)
}

export function checkedShifts(shifts) {
  const sorted = shifts
    .map(shift => ({ ...shift, from: toMinute(shift.start), to: toMinute(shift.end) }))
    .sort((a, b) => a.from - b.from)
  for (const shift of sorted) if (shift.to <= shift.from) throw new Error('Bad shift: ' + shift.start)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].from < sorted[i - 1].to) throw new Error('Overlapping shifts: ' + sorted[i].start)
  }
  return sorted
}

export function workedMinutes({ from, to, breakMinutes = 0 }) {
  const start = quarterAfter(from)
  const length = quarterBefore(to) - start
  if (length <= 0) return null
  const pause = breakLength(length, breakMinutes)
  const pauseStart = Math.floor((length - pause) / 2)
  const minutes = []
  for (let i = 0; i < length; i++) if (i < pauseStart || i >= pauseStart + pause) minutes.push(start + i)
  return { start, minutes }
}
`,
    'src/pay.js': `import { checkedShifts, workedMinutes } from './shifts.js'
import { DAY_MINUTES, dayOf, dayText, weekdayFromMonday } from './time.js'

const EXTRA = { night: 25, sunday: 50, holiday: 125, overtime: 50 }
const NIGHT_START = 22 * 60
const NIGHT_END = 6 * 60
const DAY_LIMIT = 8 * 60
const WEEK_LIMIT = 40 * 60
const SUNDAY = 6
const PERCENT_MINUTES = 6000

function timeExtra(minute, holidays) {
  const day = dayOf(minute)
  if (holidays.has(dayText(day))) return EXTRA.holiday
  if (weekdayFromMonday(day) === SUNDAY) return EXTRA.sunday
  const time = minute - day * DAY_MINUTES
  return time >= NIGHT_START || time < NIGHT_END ? EXTRA.night : 0
}

function newWeek(monday) {
  return { monday, minutes: 0, overtimeMinutes: 0, byPercent: new Map(), byDay: new Map(), normal: 0 }
}

function addMinute(week, day, percent) {
  const dayMinutes = week.byDay.get(day) ?? 0
  week.byDay.set(day, dayMinutes + 1)
  week.minutes++
  const isOvertime = dayMinutes >= DAY_LIMIT || week.normal >= WEEK_LIMIT
  if (isOvertime) week.overtimeMinutes++
  else week.normal++
  const total = percent + (isOvertime ? EXTRA.overtime : 0)
  week.byPercent.set(total, (week.byPercent.get(total) ?? 0) + 1)
}

function toEntry(week, hourlyCents) {
  let units = 0
  for (const [percent, minutes] of week.byPercent) units += minutes * (100 + percent)
  return {
    week: dayText(week.monday),
    minutes: week.minutes,
    overtimeMinutes: week.overtimeMinutes,
    extra: Object.fromEntries([...week.byPercent].filter(([percent]) => percent > 0)),
    cents: Math.floor((units * hourlyCents + PERCENT_MINUTES / 2) / PERCENT_MINUTES),
  }
}

export function payWeeks({ hourlyCents, shifts, holidays = [] }) {
  const holidaySet = new Set(holidays)
  const weeks = new Map()
  for (const shift of checkedShifts(shifts)) {
    const worked = workedMinutes(shift)
    if (!worked) continue
    const day = dayOf(worked.start)
    const monday = day - weekdayFromMonday(day)
    if (!weeks.has(monday)) weeks.set(monday, newWeek(monday))
    for (const minute of worked.minutes) addMinute(weeks.get(monday), day, timeExtra(minute, holidaySet))
  }
  return [...weeks.values()].map(week => toEntry(week, hourlyCents))
}
`,
  },
  wrong: [
    {
      name: 'uses the day of the start for the whole shift when it looks for Sundays',
      edits: [
        {
          file: 'src/pay.js',
          find: 'timeExtra(minute, holidaySet))',
          put: 'Math.max(timeExtra(minute, holidaySet) === EXTRA.night ? EXTRA.night : 0, timeExtra(worked.start, holidaySet)))',
        },
      ],
    },
    {
      name: 'counts daily overtime towards the 40 hours',
      edits: [
        {
          file: 'src/pay.js',
          find: 'week.normal >= WEEK_LIMIT',
          put: 'week.minutes > WEEK_LIMIT',
        },
      ],
    },
  ],
}
