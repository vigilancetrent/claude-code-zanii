import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const zoneSchedule: EvalTask = {
  id: 'hard-zone-schedule',
  runtime: 'node',
  prompt:
    'Create src/schedule.js exporting nextRuns(rule, zone, after, count). It returns the next count moments after the moment after at which a job runs, as an array of texts like "2025-03-30T01:00:00Z". docs/schedule.md describes the rules. Some of them differ from cron on purpose. Node has the time zone data in Intl. The result must not depend on the time zone of the computer.',
  files: {
    ...MODULE_PACKAGE,
    'docs/schedule.md': `# Schedules

rule has five fields with one or more spaces between them (spaces at both ends do no harm): minute (0 to 59), hour (0 to 23), day of the month (1 to 31), month (1 to 12), day of the week (0 to 7, where 0 and 7 are Sunday). zone is a name like "Europe/Berlin". after is a text like "2025-03-01T00:00:00Z". A run at exactly after is not in the result.

## Fields

1. A field is one or more parts with commas between them. A part is *, a number, or a range a-b. * and ranges can have a step: */15 or 10-40/10. A step counts from the start of the range, so 10-40/20 is 10 and 30. A step is at least 1.
2. Months can also be JAN to DEC, days of the week SUN to SAT, in any letter case, also in ranges.
3. A range in days of the week may go over the end: FRI-MON is Friday, Saturday, Sunday and Monday. SAT-7 is Saturday and Sunday. In the other fields the start must not be larger than the end.
4. L in the day of the month is the last day of the month. It cannot be part of a range.
5. A day must fit the day of the month, the month and the day of the week, all three. So 0 9 13 * FRI runs only on a Friday the 13th. (cron does this differently.)
6. Anything else throws Error("Bad rule: <field>") with the text of the first bad field. If there are not exactly five fields, the message is "Bad rule: <rule>" with the whole rule. An unknown zone throws Error("Bad zone: <zone>").

## Clock changes

The fields are compared with the local time in the zone.

7. A local time that comes twice, because the clock is set back, runs only the first time. If the hour field begins with *, it runs both times.
8. A local time that does not exist, because the clock is set forward, runs at the first moment after the gap. Several runs that would move to the same moment, or that meet a normal run there, are one run. If the hour field begins with *, times that do not exist are left out instead.
9. The size of a change can be any number of minutes, for example 30 in Australia/Lord_Howe, and it can be at midnight.

## End

10. The search covers 30 years from after. If there are fewer runs in them, the result is shorter, and a rule like 0 0 30 2 * gives an empty array. Such an answer must come within 5 seconds.
`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { nextRuns } from './src/schedule.js'
const BERLIN = 'Europe/Berlin'; const runs = (rule, zone, after, count) => nextRuns(rule, zone, after + 'Z', count).join(' ').replaceAll(':00Z', '')
for (const [rule, zone, after, count, want] of [
  ['0 9 * * *', 'UTC', '2025-01-01T09:00:00', 2, '2025-01-02T09:00 2025-01-03T09:00'], ['0 9 * * *', 'UTC', '2025-01-01T08:59:59', 1, '2025-01-01T09:00'], ['*/20 9-10 * * 1-5', 'UTC', '2025-01-03T10:20:00', 3, '2025-01-03T10:40 2025-01-06T09:00 2025-01-06T09:20'], ['10-40/20,5 0 1 JAN,jul *', 'UTC', '2025-01-01T00:06:00', 4, '2025-01-01T00:10 2025-01-01T00:30 2025-07-01T00:05 2025-07-01T00:10'],
  ['0 9 13 * FRI', 'UTC', '2025-01-01T00:00:00', 3, '2025-06-13T09:00 2026-02-13T09:00 2026-03-13T09:00'], ['0 0 L * *', 'UTC', '2024-01-31T12:00:00', 3, '2024-02-29T00:00 2024-03-31T00:00 2024-04-30T00:00'], ['0 0 15,L 2 *', 'UTC', '2025-01-01T00:00:00', 3, '2025-02-15T00:00 2025-02-28T00:00 2026-02-15T00:00'], ['0 0 * * fri-MON', 'UTC', '2025-01-01T00:00:00', 5, '2025-01-03T00:00 2025-01-04T00:00 2025-01-05T00:00 2025-01-06T00:00 2025-01-10T00:00'], ['0 0 * * SAT-7', 'UTC', '2025-01-01T00:00:00', 3, '2025-01-04T00:00 2025-01-05T00:00 2025-01-11T00:00'], ['0 0 * * 7', 'UTC', '2025-01-01T00:00:00', 2, '2025-01-05T00:00 2025-01-12T00:00'], ['0 0 * * 0', 'UTC', '2025-01-01T00:00:00', 1, '2025-01-05T00:00'], ['0 0 * * FRI-MON/2', 'UTC', '2025-01-01T00:00:00', 3, '2025-01-03T00:00 2025-01-05T00:00 2025-01-10T00:00'], ['59 23 31 12 *', 'UTC', '2025-12-31T23:59:00', 1, '2026-12-31T23:59'], ['  0   9 * * * ', 'UTC', '2025-01-01T00:00:00', 1, '2025-01-01T09:00'],
  ['30 2 * * *', BERLIN, '2025-03-28T12:00:00', 3, '2025-03-29T01:30 2025-03-30T01:00 2025-03-31T00:30'], ['0,15,30 2,3 * * *', BERLIN, '2025-03-30T00:00:00', 4, '2025-03-30T01:00 2025-03-30T01:15 2025-03-30T01:30 2025-03-31T00:00'], ['*/30 * * * *', BERLIN, '2025-03-30T00:00:00', 3, '2025-03-30T00:30 2025-03-30T01:00 2025-03-30T01:30'], ['30 */2 * * *', BERLIN, '2025-03-29T22:00:00', 3, '2025-03-29T23:30 2025-03-30T02:30 2025-03-30T04:30'], ['15 2 * * *', BERLIN, '2025-10-25T12:00:00', 2, '2025-10-26T00:15 2025-10-27T01:15'], ['15 2 * * *', BERLIN, '2025-10-26T00:15:00', 1, '2025-10-27T01:15'], ['15 * * * *', BERLIN, '2025-10-25T23:30:00', 3, '2025-10-26T00:15 2025-10-26T01:15 2025-10-26T02:15'], ['30,45 1-3 * * *', BERLIN, '2025-10-26T00:35:00', 3, '2025-10-26T00:45 2025-10-26T02:30 2025-10-26T02:45'], ['0 3 * * *', BERLIN, '2025-10-26T00:00:00', 1, '2025-10-26T02:00'], ['20,40 */2 * * *', BERLIN, '2025-10-25T23:00:00', 5, '2025-10-26T00:20 2025-10-26T00:40 2025-10-26T01:20 2025-10-26T01:40 2025-10-26T03:20'],
  ['15 2 * * *', 'Australia/Lord_Howe', '2025-10-04T00:00:00', 2, '2025-10-04T15:30 2025-10-05T15:15'], ['45 1 * * *', 'Australia/Lord_Howe', '2025-04-05T00:00:00', 2, '2025-04-05T14:45 2025-04-06T15:15'], ['45 * * * *', 'Australia/Lord_Howe', '2025-04-05T14:00:00', 3, '2025-04-05T14:45 2025-04-05T15:15 2025-04-05T16:15'], ['0 0 * * *', 'America/Sao_Paulo', '2018-11-02T12:00:00', 3, '2018-11-03T03:00 2018-11-04T03:00 2018-11-05T02:00'], ['30 23 * * *', 'America/Sao_Paulo', '2018-02-17T00:00:00', 3, '2018-02-17T01:30 2018-02-18T01:30 2018-02-19T02:30'], ['30 * 17 2 *', 'America/Sao_Paulo', '2018-02-18T00:45:00', 3, '2018-02-18T01:30 2018-02-18T02:30 2019-02-17T03:30'],
  ['30 9 * * MON', 'Asia/Kathmandu', '2025-01-01T00:00:00', 1, '2025-01-06T03:45'], ['0 0 1 1 *', 'Pacific/Auckland', '2025-01-01T00:00:00', 1, '2025-12-31T11:00'], ['0 18 * * *', 'America/Los_Angeles', '2025-01-01T01:00:00', 2, '2025-01-01T02:00 2025-01-02T02:00'], ['30 2 * 3 SUN', 'America/New_York', '2025-03-01T00:00:00', 2, '2025-03-02T07:30 2025-03-09T07:00'],
]) assert.equal(runs(rule, zone, after, count), want, rule + ' ' + zone + ' ' + after)
assert.deepEqual(nextRuns('0 0 1 1 *', 'UTC', '2025-06-01T00:00:00Z', 0), []); assert.deepEqual(nextRuns('* * * * *', 'UTC', '2025-06-01T00:00:30Z', 1), ['2025-06-01T00:01:00Z'])
const started = Date.now(); assert.deepEqual(nextRuns('0 0 30 2 *', BERLIN, '2025-01-01T00:00:00Z', 5), []); assert.equal(nextRuns('0 0 29 2 MON', 'UTC', '2025-01-01T00:00:00Z', 5).join(), '2044-02-29T00:00:00Z'); assert.equal(nextRuns('0 12 1 1 *', BERLIN, '2025-01-02T00:00:00Z', 99).length, 30); assert.ok(Date.now() - started < 15000, 'too slow')
const bad = (rule, text) => assert.throws(() => nextRuns(rule, 'UTC', '2025-01-01T00:00:00Z', 1), error => { assert.equal(error.message, 'Bad rule: ' + text); return true })
for (const field of ['60', '-1', '*/0', 'x', '1-', '5-1', '1,,2', ',1', '1/5', '*/', '1.5', 'L', '1-2-3', '*-5', '1/', '1e1', '+1', 'JAN', '**', '1-5/2/2']) bad(field + ' * * * *', field)
bad('0 24 * * *', '24'); bad('0 0 0 * *', '0'); bad('0 0 32 * *', '32'); bad('0 0 L-3 * *', 'L-3'); bad('0 0 1-L * *', '1-L'); bad('0 0 * 13 *', '13'); bad('0 0 * NOV-FEB *', 'NOV-FEB'); bad('0 0 * * 8', '8'); bad('0 0 * * MONDAY', 'MONDAY'); bad('0 0 * * L', 'L'); bad('0 9 * *', '0 9 * *'); bad('0 9 * * * *', '0 9 * * * *'); bad('', ''); bad('0 25 40 * *', '25')
for (const zone of ['Mars/Base', '', undefined]) assert.throws(() => nextRuns('* * * * *', zone, '2025-01-01T00:00:00Z', 1), error => error.message === 'Bad zone: ' + zone)
for (const zone of ['America/New_York', 'Asia/Tokyo']) { const run = spawnSync('node', ['--input-type=module', '-e', "import { nextRuns } from './src/schedule.js'; console.log(nextRuns('30 2 * * *', 'Europe/Berlin', '2025-03-08T12:00:00Z', 2).join() + nextRuns('30 2 30 3 *', 'Europe/Berlin', '2025-03-08T12:00:00Z', 1))"], { encoding: 'utf8', env: { ...process.env, TZ: zone } }); assert.equal(run.stdout.trim(), '2025-03-09T01:30:00Z,2025-03-10T01:30:00Z2025-03-30T01:00:00Z', zone) }`,
}
