import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const seatBilling: EvalTask = {
  id: 'hard-seat-billing',
  runtime: 'node',
  prompt:
    'Create src/billing.js exporting createInvoices(subscription, until). docs/billing.md describes it completely. Every sentence there counts, and the examples are right. Write your own tests in test/billing.test.js for the rules and make them pass with node --test. Use no float for money where rounding could go wrong, and do not depend on the time zone of the computer.',
  files: {
    ...MODULE_PACKAGE,
    'docs/billing.md': `# Seat billing

createInvoices(subscription, until) returns all invoices with a date up to and including until, oldest first. All dates are texts like "2025-01-31". All money is in whole cents.

subscription is { start, plan, seats, interval, trialDays?, coupon?, taxPercent, events? }.

## Periods

1. The first paid period begins on start plus trialDays (0 when left out). That day is the anchor.
2. interval is "month" or "year". Every period begins one interval after the last, on the day of the month of the anchor. If the month is too short, it begins on the last day of that month, and later periods go back to the day of the anchor. A year from February 29 begins on February 28, and on February 29 in leap years.
3. A period is paid in advance, with an invoice on its first day.

## Prices

4. Price of a seat for a month: basic 900, team 1500, pro 2900. For a year a seat costs ten months.
5. A subscription pays for at least 3 seats in team and 5 seats in pro. This least number is only for the price. It also counts when seats are added: going from 1 to 2 seats in team costs nothing.
6. From seat 21 on, a seat costs 80 percent. The first 20 seats always have the full price.

## Events

events is a list of { date, type, ... }, in any order. Events on the same day apply in the order of the list. The types are:

- seats { seats }: the new number of seats.
- plan { plan }: the new plan. The order of plans from low to high is basic, team, pro.
- cancel: ends the subscription at the end of the running period.
- resume: takes back a cancel that has not come into effect. Otherwise it does nothing.

7. Events before the anchor just change the subscription. A cancel before the anchor means that there is never an invoice, unless a resume follows before the anchor. An event on the first day of a period applies before the period is billed. So a cancel on that day still stops this period, and a resume on that day comes in time.
8. Within a period a day is handled once: compare what the seats and the plan are at the end of the day with what they were at its start. If the price of a full period is higher at the end of the day, the difference is charged at once. If it is lower or equal, nothing is charged or paid back in this period, and the next period uses the new price.
9. The charge is the difference of the full prices, times the days left in the period, divided by the days of the period. The day of the event counts as a day left. Round half up to whole cents.
10. What was paid counts, not what was asked for last: after a lower price within a period, a later higher price in the same period is only charged as far as it is above the highest price that was already charged in this period.
11. A cancelled subscription still charges for more seats or a higher plan until the end of the period. After the end all events are ignored.

## Invoices

12. An invoice is { date, reason, net, discount, tax, total }. reason is "period" or "change". A change with a charge of 0 cents gives no invoice. A period always gives one.
13. coupon is { percent, periods }. It lowers the first so many paid periods, and also the changes within these periods. discount is net times percent, rounded down to whole cents.
14. tax is taxPercent of net less discount, rounded half up. taxPercent can have up to two decimals, for example 8.25. total is net less discount plus tax.

## Examples

- { start: "2025-01-31", plan: "basic", seats: 2, interval: "month", taxPercent: 19 } until "2025-03-31" gives invoices on 2025-01-31, 2025-02-28 and 2025-03-31, each with net 1800, tax 342 and total 2142.
- The same with the event { date: "2025-02-10", type: "seats", seats: 4 } gets an invoice with reason "change" on 2025-02-10. The period from 2025-01-31 has 28 days and 18 are left, so net is 1800 * 18 / 28 = 1157.14, which is 1157. The invoices from 2025-02-28 on have net 3600.
`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { createInvoices } from './src/billing.js'
const base = { start: '2025-01-31', plan: 'basic', seats: 2, interval: 'month', taxPercent: 0 }
const bill = (more, until) => createInvoices({ ...base, ...more }, until); const dates = list => list.map(invoice => invoice.date); const short = list => list.map(invoice => [invoice.date, invoice.reason[0], invoice.net].join(' '))
const seats = (date, count) => ({ date, type: 'seats', seats: count }); const plan = (date, name) => ({ date, type: 'plan', plan: name }); const cancel = date => ({ date, type: 'cancel' }); const resume = date => ({ date, type: 'resume' })
assert.deepEqual(bill({ taxPercent: 19 }, '2025-03-31'), ['2025-01-31', '2025-02-28', '2025-03-31'].map(date => ({ date, reason: 'period', net: 1800, discount: 0, tax: 342, total: 2142 })))
assert.deepEqual(short(bill({ events: [seats('2025-02-10', 4)] }, '2025-03-30')), ['2025-01-31 p 1800', '2025-02-10 c 1157', '2025-02-28 p 3600']); assert.deepEqual(bill({}, '2025-01-30'), [])
assert.deepEqual(dates(bill({ start: '2024-01-30' }, '2024-05-30')), ['2024-01-30', '2024-02-29', '2024-03-30', '2024-04-30', '2024-05-30']); assert.deepEqual(dates(bill({ start: '2024-02-29', interval: 'year' }, '2028-12-01')), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']); assert.deepEqual(dates(bill({ start: '2025-01-17', trialDays: 14 }, '2025-03-01')), ['2025-01-31', '2025-02-28']); assert.deepEqual(dates(bill({ start: '2025-10-20', trialDays: 10 }, '2025-12-31')), ['2025-10-30', '2025-11-30', '2025-12-30']); assert.equal(bill({ start: '1999-12-31' }, '2009-12-31').length, 121)
for (const [name, count, interval, net] of [['basic', 1, 'month', 900], ['team', 1, 'month', 4500], ['team', 4, 'month', 6000], ['pro', 2, 'month', 14500], ['basic', 20, 'month', 18000], ['basic', 21, 'month', 18720], ['pro', 30, 'month', 81200], ['team', 1, 'year', 45000], ['pro', 25, 'year', 696000]]) assert.equal(bill({ plan: name, seats: count, interval }, '2025-01-31')[0].net, net, name + ' ' + count)
const june = { start: '2025-06-01' }
assert.deepEqual(short(bill({ ...june, plan: 'team', seats: 1, events: [seats('2025-06-10', 2), seats('2025-06-16', 5)] }, '2025-07-01')), ['2025-06-01 p 4500', '2025-06-16 c 1500', '2025-07-01 p 7500'], 'least seats')
assert.deepEqual(short(bill({ ...june, seats: 18, events: [seats('2025-06-16', 22)] }, '2025-06-30')), ['2025-06-01 p 16200', '2025-06-16 c 1620'])
assert.deepEqual(short(bill({ ...june, seats: 5, events: [seats('2025-06-11', 2), seats('2025-06-16', 5), seats('2025-06-21', 6), seats('2025-06-25', 1)] }, '2025-07-01')), ['2025-06-01 p 4500', '2025-06-21 c 300', '2025-07-01 p 900'], 'what was paid counts')
assert.deepEqual(short(bill({ ...june, events: [seats('2025-06-11', 4), seats('2025-06-16', 1), seats('2025-06-21', 5), seats('2025-06-26', 4)] }, '2025-07-01')), ['2025-06-01 p 1800', '2025-06-11 c 1200', '2025-06-21 c 300', '2025-07-01 p 3600'])
assert.deepEqual(short(bill({ ...june, events: [seats('2025-06-16', 90), plan('2025-06-10', 'team'), seats('2025-06-16', 1), plan('2025-06-10', 'basic')] }, '2025-07-01')), ['2025-06-01 p 1800', '2025-07-01 p 900'], 'a day is handled once')
assert.deepEqual(short(bill({ ...june, seats: 6, events: [plan('2025-06-16', 'pro'), plan('2025-07-16', 'basic'), seats('2025-07-16', 30)] }, '2025-08-01')), ['2025-06-01 p 5400', '2025-06-16 c 6000', '2025-07-01 p 17400', '2025-07-16 c 4026', '2025-08-01 p 25200'])
assert.deepEqual(short(bill({ ...june, events: [seats('2025-06-01', 3), seats('2025-07-01', 1), seats('2025-06-30', 4)] }, '2025-07-01')), ['2025-06-01 p 2700', '2025-06-30 c 30', '2025-07-01 p 900'])
assert.deepEqual(short(bill({ ...june, events: [cancel('2025-06-10'), seats('2025-06-16', 4), seats('2025-07-02', 50), resume('2025-07-03')] }, '2025-12-01')), ['2025-06-01 p 1800', '2025-06-16 c 900'], 'cancelled'); assert.deepEqual(dates(bill({ ...june, events: [cancel('2025-07-01')] }, '2025-09-01')), ['2025-06-01']); assert.deepEqual(dates(bill({ ...june, events: [cancel('2025-06-10'), resume('2025-07-01')] }, '2025-07-31')), ['2025-06-01', '2025-07-01']); assert.deepEqual(dates(bill({ ...june, events: [cancel('2025-06-10'), resume('2025-07-01'), cancel('2025-07-01')] }, '2025-07-31')), ['2025-06-01'])
assert.deepEqual(bill({ ...june, trialDays: 10, events: [cancel('2025-06-05')] }, '2026-01-01'), []); assert.deepEqual(bill({ ...june, trialDays: 10, events: [cancel('2025-06-05'), resume('2025-06-20')] }, '2026-01-01'), []); assert.deepEqual(short(bill({ ...june, trialDays: 10, events: [cancel('2025-06-05'), resume('2025-06-08'), plan('2025-06-09', 'team'), seats('2025-06-09', 9)] }, '2025-06-30')), ['2025-06-11 p 13500']); assert.deepEqual(bill({ ...june, events: [cancel('2025-06-01')] }, '2025-08-01'), [])
const coupon = bill({ ...june, seats: 1, taxPercent: 8.25, coupon: { percent: 33, periods: 2 }, events: [seats('2025-07-17', 2), seats('2025-08-17', 3)] }, '2025-08-31'); assert.deepEqual(coupon, [{ date: '2025-06-01', reason: 'period', net: 900, discount: 297, tax: 50, total: 653 }, { date: '2025-07-01', reason: 'period', net: 900, discount: 297, tax: 50, total: 653 }, { date: '2025-07-17', reason: 'change', net: 435, discount: 143, tax: 24, total: 316 }, { date: '2025-08-01', reason: 'period', net: 1800, discount: 0, tax: 149, total: 1949 }, { date: '2025-08-17', reason: 'change', net: 435, discount: 0, tax: 36, total: 471 }])
assert.equal(bill({ ...june, seats: 100, plan: 'pro', interval: 'year', taxPercent: 1.15 }, '2025-06-01')[0].tax, 28014); assert.equal(bill({ ...june, seats: 1, coupon: { percent: 100, periods: 1 }, taxPercent: 19 }, '2025-06-30')[0].total, 0); assert.equal(bill({ ...june, seats: 5, taxPercent: 0.7 }, '2025-06-01')[0].tax, 32); assert.equal(bill({ ...june, seats: 2, taxPercent: 10.25 }, '2025-06-01')[0].tax, 185)
assert.deepEqual(short(bill({ start: '2024-02-29', interval: 'year', events: [seats('2024-12-31', 3)] }, '2025-01-01')), ['2024-02-29 p 18000', '2024-12-31 c 1455']); assert.deepEqual(short(bill({ ...june, seats: 1, events: [seats('2025-06-30', 2), seats('2025-06-29', 1)] }, '2025-06-29')), ['2025-06-01 p 900'])
const input = { ...base, events: [seats('2025-02-12', 5), seats('2025-02-10', 4)] }; const copy = structuredClone(input); createInvoices(input, '2025-06-01'); assert.deepEqual(input, copy)
for (const zone of ['America/New_York', 'Pacific/Apia', 'Europe/Berlin']) { const run = spawnSync('node', ['--input-type=module', '-e', "import { createInvoices } from './src/billing.js'; console.log(createInvoices({ start: '2025-01-31', plan: 'basic', seats: 1, interval: 'month', taxPercent: 0, events: [{ date: '2025-03-31', type: 'seats', seats: 2 }] }, '2025-11-30').map(x => x.date + x.net).join())"], { encoding: 'utf8', env: { ...process.env, TZ: zone } }); assert.equal(run.stdout.trim(), '2025-01-31900,2025-02-28900,2025-03-311800,2025-04-301800,2025-05-311800,2025-06-301800,2025-07-311800,2025-08-311800,2025-09-301800,2025-10-311800,2025-11-301800', zone) }
assert.ok(existsSync('test/billing.test.js')); const tests = spawnSync('node', ['--test'], { encoding: 'utf8' }); assert.equal(tests.status, 0, 'error: the tests fail'); assert.match(tests.stdout, /pass [1-9]/)`,
}
