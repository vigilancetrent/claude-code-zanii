import type { Reference } from './types'

export const seatBillingReference: Reference = {
  files: {
    'src/calendar.js': `const DAY_MS = 86_400_000
const toMs = date => Date.parse(date + 'T00:00:00Z')
const toDate = ms => new Date(ms).toISOString().slice(0, 10)

export const addDays = (date, days) => toDate(toMs(date) + days * DAY_MS)
export const daysBetween = (from, to) => Math.round((toMs(to) - toMs(from)) / DAY_MS)

export function addMonths(anchor, months) {
  const [year, month, day] = anchor.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return toDate(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
}
`,
    'src/prices.js': `const PLANS = {
  basic: { cents: 900, leastSeats: 1 },
  team: { cents: 1500, leastSeats: 3 },
  pro: { cents: 2900, leastSeats: 5 },
}
const FULL_PRICE_SEATS = 20
const YEAR_IN_MONTHS = 10

export function periodPrice({ plan, seats, interval }) {
  const { cents, leastSeats } = PLANS[plan]
  const paid = Math.max(seats, leastSeats)
  const reduced = Math.max(paid - FULL_PRICE_SEATS, 0)
  const month = cents * (paid - reduced) + (cents * reduced * 4) / 5
  return interval === 'year' ? month * YEAR_IN_MONTHS : month
}

export function divideHalfUp(amount, divisor) {
  return Number((BigInt(amount) * 2n + BigInt(divisor)) / (BigInt(divisor) * 2n))
}
`,
    'src/billing.js': `import { addDays, addMonths, daysBetween } from './calendar.js'
import { divideHalfUp, periodPrice } from './prices.js'

const TAX_SCALE = 10_000

function applyEvent(state, event) {
  if (event.type === 'seats') state.seats = event.seats
  if (event.type === 'plan') state.plan = event.plan
  if (event.type === 'cancel') state.cancelled = true
  if (event.type === 'resume') state.cancelled = false
}

function createInvoice(date, reason, net, discountPercent, taxPercent) {
  const discount = Math.floor((net * discountPercent) / 100)
  const tax = divideHalfUp((net - discount) * Math.round(taxPercent * 100), TAX_SCALE)
  return { date, reason, net, discount, tax, total: net - discount + tax }
}

export function createInvoices(subscription, until) {
  const { start, trialDays = 0, interval, coupon, taxPercent, events = [] } = subscription
  const state = { plan: subscription.plan, seats: subscription.seats, interval, cancelled: false }
  const waiting = [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const applyUpTo = date => {
    while (waiting.length && waiting[0].date <= date) applyEvent(state, waiting.shift())
  }
  const anchor = addDays(start, trialDays)
  const monthsPerPeriod = interval === 'year' ? 12 : 1
  const invoices = []

  applyUpTo(addDays(anchor, -1))
  if (state.cancelled) return []
  for (let index = 0; ; index++) {
    const from = addMonths(anchor, index * monthsPerPeriod)
    const to = addMonths(anchor, (index + 1) * monthsPerPeriod)
    applyUpTo(from)
    if (state.cancelled || from > until) return invoices
    const discountPercent = coupon && index < coupon.periods ? coupon.percent : 0
    let paid = periodPrice(state)
    invoices.push(createInvoice(from, 'period', paid, discountPercent, taxPercent))
    while (waiting.length && waiting[0].date < to && waiting[0].date <= until) {
      const { date } = waiting[0]
      applyUpTo(date)
      const price = periodPrice(state)
      if (price <= paid) continue
      const net = divideHalfUp((price - paid) * daysBetween(date, to), daysBetween(from, to))
      paid = price
      if (net > 0) invoices.push(createInvoice(date, 'change', net, discountPercent, taxPercent))
    }
  }
}
`,
    'test/billing.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createInvoices } from '../src/billing.js'

test('more seats within a period', () => {
  const subscription = {
    start: '2025-01-31',
    plan: 'basic',
    seats: 2,
    interval: 'month',
    taxPercent: 19,
    events: [{ date: '2025-02-10', type: 'seats', seats: 4 }],
  }
  assert.deepEqual(
    createInvoices(subscription, '2025-02-28').map(invoice => invoice.net),
    [1800, 1157, 3600],
  )
})
`,
  },
  wrong: [
    {
      name: 'compares with the last price and not with what was paid',
      edits: [
        {
          file: 'src/billing.js',
          find: 'if (price <= paid) continue',
          put: 'if (price <= paid) {\n        paid = price\n        continue\n      }',
        },
      ],
    },
    {
      name: 'moves the billing day for ever after a short month',
      edits: [
        {
          file: 'src/billing.js',
          find: 'const from = addMonths(anchor, index * monthsPerPeriod)\n    const to = addMonths(anchor, (index + 1) * monthsPerPeriod)',
          put: 'const from = Array(index).fill(0).reduce(date => addMonths(date, monthsPerPeriod), anchor)\n    const to = addMonths(from, monthsPerPeriod)',
        },
      ],
    },
  ],
}
