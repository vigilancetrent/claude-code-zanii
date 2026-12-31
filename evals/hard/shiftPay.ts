import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const shiftPay: EvalTask = {
  id: 'hard-shift-pay',
  runtime: 'node',
  prompt:
    'Create src/pay.js exporting payWeeks(input), which works out the wages of one person. docs/pay.md is the full agreement with the works council. Build all of it. The example at the end is right. Do not change the input, and do not depend on the time zone of the computer.',
  files: {
    ...MODULE_PACKAGE,
    'docs/pay.md': `# Wages

payWeeks({ hourlyCents, shifts, holidays }) returns one entry per week with shifts, oldest first. hourlyCents is a whole number. holidays is a list of dates like "2025-05-01" and may be left out. Shifts can come in any order.

A shift is { start, end, breakMinutes? } with local times like "2025-03-03T22:07". There is no change to or from summer time in these texts: every day has 24 hours.

## Working time

1. The start is moved forward to the next full quarter of an hour, the end back to the last one. 06:00 stays 06:00, 06:01 becomes 06:15.
2. The length of a shift is the time between these two. If nothing is left, the shift does not count at all, and no week is listed because of it.
3. A shift longer than 6 hours has a break of at least 30 minutes, one longer than 9 hours of at least 45 minutes. If breakMinutes is higher, that counts, but never more than the length of the shift. For shorter shifts only breakMinutes counts.
4. The break lies in the middle of the shift. It begins (length - break) / 2 minutes after the start, rounded down to whole minutes. Time in the break is not paid and does not count as working time.

## Weeks and days

5. A shift belongs as a whole to the day on which it starts (after rule 1), and that day to the week from Monday to Sunday.
6. Extra pay for Sundays, holidays and nights goes by the actual minute, not by the day of the shift. A shift from Saturday 22:00 to Sunday 06:00 has 2 hours on Saturday.

## Extra pay

7. Night is from 22:00 to 06:00 and gives 25 percent. Sunday gives 50 percent. A holiday gives 125 percent. If several apply to a minute, only the highest counts.
8. Working time over 8 hours on a day is overtime. All shifts of a day count together, in the order of their start. The last minutes are the overtime.
9. Working time over 40 hours in a week is overtime too. Only the minutes that are not overtime after rule 8 count towards the 40 hours.
10. Overtime gives 50 percent, and this is added to the extra pay of rule 7.

## Result

11. An entry is { week, minutes, overtimeMinutes, extra, cents }. week is the date of the Monday. minutes is all working time. extra maps each percentage above 0 that occurs, as text, to its minutes, for example { "25": 60, "75": 15 }.
12. cents is the whole pay of the week with all extra pay. Round once, at the very end, half up.

## Errors

13. A shift whose end is not after its start (before rule 1) throws Error("Bad shift: <start>").
14. Two shifts that overlap (before rule 1) throw Error("Overlapping shifts: <start of the later one>"). A shift may start at the minute the other ends.

## Example

With hourlyCents 1001 and one shift from 2025-03-03T13:50 to 2025-03-03T23:10: it counts from 14:00 to 23:00, which is 9 hours, so the break is 30 minutes, from 18:15 to 18:45. minutes is 510, overtimeMinutes 30. extra is { "25": 30, "75": 30 }. cents is 1001 * (450 + 30 * 1.25 + 30 * 1.75) / 60 = 9009.
`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { payWeeks } from './src/pay.js'
const shift = (start, end, breakMinutes) => ({ start: '2025-' + start, end: '2025-' + end, ...(breakMinutes === undefined ? {} : { breakMinutes }) })
const pay = (shifts, more = {}) => payWeeks({ hourlyCents: 6000, shifts, ...more }); const brief = shifts => pay(shifts).map(({ week, ...rest }) => rest)
assert.deepEqual(payWeeks({ hourlyCents: 1001, shifts: [shift('03-03T13:50', '03-03T23:10')] }), [{ week: '2025-03-03', minutes: 510, overtimeMinutes: 30, extra: { 25: 30, 75: 30 }, cents: 9009 }]); assert.deepEqual(pay([]), [])
assert.deepEqual(brief([shift('03-04T08:01', '03-04T14:29')]), [{ minutes: 360, overtimeMinutes: 0, extra: {}, cents: 36000 }]); assert.equal(brief([shift('03-04T08:00', '03-04T14:15')])[0].minutes, 345); assert.equal(brief([shift('03-04T08:00', '03-04T17:00')])[0].minutes, 510); assert.equal(brief([shift('03-04T08:00', '03-04T17:15')])[0].minutes, 510); assert.equal(brief([shift('03-04T08:00', '03-04T12:00', 20)])[0].minutes, 220); assert.equal(brief([shift('03-04T08:00', '03-04T16:00', 20)])[0].minutes, 450); assert.equal(brief([shift('03-04T08:00', '03-04T16:00', 60)])[0].minutes, 420); assert.deepEqual(pay([shift('03-04T08:01', '03-04T08:29'), shift('03-12T08:14', '03-12T08:16')]), []); assert.deepEqual(brief([shift('03-04T08:00', '03-04T09:00', 90)]), [{ minutes: 0, overtimeMinutes: 0, extra: {}, cents: 0 }])
assert.deepEqual(brief([shift('03-08T22:00', '03-09T06:00')]), [{ minutes: 450, overtimeMinutes: 0, extra: { 25: 120, 50: 330 }, cents: 12000 * 1.25 + 33000 * 1.5 }]); assert.deepEqual(brief([shift('03-04T20:00', '03-05T01:00', 61)]), [{ minutes: 239, overtimeMinutes: 0, extra: { 25: 120 }, cents: 26900 }], 'break in the middle')
assert.deepEqual(pay([shift('03-09T20:00', '03-10T02:00')]), [{ week: '2025-03-03', minutes: 360, overtimeMinutes: 0, extra: { 25: 120, 50: 240 }, cents: 51000 }], 'the week of the start'); assert.deepEqual(pay([shift('03-09T23:46', '03-10T02:00')]).map(entry => entry.week), ['2025-03-10'], 'moved to Monday')
assert.deepEqual(pay([shift('05-01T20:00', '05-02T02:00'), shift('05-04T10:00', '05-04T12:00')], { holidays: ['2025-05-01', '2025-05-04'] }), [{ week: '2025-04-28', minutes: 480, overtimeMinutes: 0, extra: { 25: 120, 125: 360 }, cents: 96000 }])
assert.deepEqual(brief([shift('03-04T16:00', '03-04T22:30'), shift('03-04T06:00', '03-04T10:00'), shift('03-05T06:00', '03-05T10:00')]), [{ minutes: 840, overtimeMinutes: 120, extra: { 50: 90, 75: 30 }, cents: 90750 }])
const long = [1, 2, 3, 4, 5].map(day => shift('06-0' + (day + 1) + 'T07:00', '06-0' + (day + 1) + 'T15:45', 0)); assert.deepEqual(brief(long), [{ minutes: 2475, overtimeMinutes: 75, extra: { 50: 75 }, cents: 251250 }]); assert.deepEqual(brief([...long, shift('06-08T10:00', '06-08T12:00')]), [{ minutes: 2595, overtimeMinutes: 195, extra: { 50: 75, 100: 120 }, cents: 275250 }], 'weekly overtime')
assert.deepEqual(brief([shift('06-07T09:00', '06-07T15:00'), ...[2, 3, 4, 5, 6].map(day => shift('06-0' + day + 'T06:00', '06-0' + day + 'T13:30'))]), [{ minutes: 2460, overtimeMinutes: 60, extra: { 50: 60 }, cents: 249000 }], 'weekly limit in the middle of a shift')
assert.equal(payWeeks({ hourlyCents: 1, shifts: [shift('03-04T08:00', '03-04T08:30')] })[0].cents, 1); assert.equal(payWeeks({ hourlyCents: 1234, shifts: [shift('03-03T08:00', '03-03T08:15'), shift('03-04T08:00', '03-04T08:15'), shift('03-05T08:00', '03-05T08:15')] })[0].cents, 926); assert.equal(payWeeks({ hourlyCents: 1111, shifts: [shift('03-03T22:00', '03-03T22:15'), shift('03-04T08:00', '03-04T08:15')] })[0].cents, 625)
assert.deepEqual(payWeeks({ hourlyCents: 1000, shifts: [{ start: '2024-12-30T08:00', end: '2024-12-30T09:00' }, { start: '2025-01-05T08:00', end: '2025-01-05T09:00' }, { start: '2024-12-29T08:00', end: '2024-12-29T09:00' }] }).map(entry => [entry.week, entry.minutes]), [['2024-12-23', 60], ['2024-12-30', 120]]); assert.equal(payWeeks({ hourlyCents: 6000, shifts: [{ start: '2024-02-28T23:00', end: '2024-02-29T01:00' }], holidays: ['2024-02-29'] })[0].extra[125], 60)
assert.throws(() => pay([shift('03-04T08:00', '03-04T08:00')]), /^Error: Bad shift: 2025-03-04T08:00$/); assert.throws(() => pay([shift('03-04T08:00', '03-03T09:00')]), /Bad shift: 2025-03-04T08:00/); assert.throws(() => pay([shift('03-04T09:59', '03-04T12:00'), shift('03-04T08:00', '03-04T10:00')]), /^Error: Overlapping shifts: 2025-03-04T09:59$/); assert.throws(() => pay([shift('03-04T08:01', '03-04T08:14'), shift('03-04T08:05', '03-04T08:10')]), /Overlapping shifts: 2025-03-04T08:05/); assert.throws(() => pay([shift('03-04T08:00', '03-05T10:00'), shift('03-04T09:00', '03-04T10:00'), shift('03-05T09:00', '03-05T12:00')]), /Overlapping shifts: 2025-03-04T09:00/); assert.equal(brief([shift('03-04T10:00', '03-04T12:00'), shift('03-04T08:00', '03-04T10:00')])[0].minutes, 240)
const input = { hourlyCents: 6000, shifts: [shift('03-05T08:00', '03-05T09:00'), shift('03-04T08:00', '03-04T09:00')], holidays: ['2025-03-05'] }; const copy = structuredClone(input); payWeeks(input); assert.deepEqual(input, copy)
for (const zone of ['America/New_York', 'Europe/Berlin']) { const run = spawnSync('node', ['--input-type=module', '-e', "import { payWeeks } from './src/pay.js'; console.log(JSON.stringify(payWeeks({ hourlyCents: 6000, shifts: [{ start: '2025-03-08T22:00', end: '2025-03-09T04:00' }, { start: '2025-03-29T22:00', end: '2025-03-30T04:00' }] }).map(x => [x.week, x.minutes, x.extra])))"], { encoding: 'utf8', env: { ...process.env, TZ: zone } }); assert.equal(run.stdout.trim(), '[["2025-03-03",360,{"25":120,"50":240}],["2025-03-24",360,{"25":120,"50":240}]]', zone) }`,
}
