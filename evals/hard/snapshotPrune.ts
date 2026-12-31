import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const snapshotPrune: EvalTask = {
  id: 'hard-snapshot-prune',
  runtime: 'node',
  prompt:
    'Build the command line program src/prune.js that decides which backups to keep. It is run as "node src/prune.js <file> [options]". docs/prune.md describes it down to the exact output, and other programs read this output, so follow it to the letter.',
  files: {
    ...MODULE_PACKAGE,
    'docs/prune.md': String.raw`# prune

    node src/prune.js <file> [options]

<file> holds one backup per line as JSON: { "id": "a1", "time": "2025-03-01T10:00:00+01:00", "tags": ["db"], "pinned": true }. tags and pinned may be left out. With - instead of a file name the lines come from standard input. Empty lines are skipped. A line may end with \r\n.

## Options

| Option | Keeps |
|---|---|
| --last N | the N newest backups |
| --daily N | the newest backup of each of the N latest days |
| --weekly N | the same for ISO weeks (Monday to Sunday) |
| --monthly N | the same for months |
| --within T | every backup at most T older than the newest one. T is a number and h or d, like 36h or 7d |
| --tag NAME | looks only at backups with this tag. Can be given more than once: a backup needs at least one of the tags |
| --json | other output, see below |

1. Options and the file name can come in any order. A value follows as the next word or after =, so --last 3 and --last=3 are the same. N is a whole number from 0. If an option other than --tag is given twice, the last one counts.
2. Days, weeks and months go by UTC, whatever offset the time has. Only days, weeks and months with at least one backup count, so --daily 3 can reach back more than three days.
3. A pinned backup is always kept. The other rules look at pinned backups like at all others.
4. Backups without a wanted tag are left out of everything, also of the output.
5. For two backups with the same time the one that comes later in the file counts as newer.

## Output

6. One line per backup, newest first: keep <id> <reasons> or remove <id>. The reasons are joined with commas, always in the order last, daily, weekly, monthly, within, pinned.
7. The last line is: <n> kept, <m> removed. If there are no backups it is the only line.
8. With --json there is a single line of JSON instead: {"keep":[{"id":"a1","reasons":["last"]}],"remove":["b2"]}, both lists newest first.

## Errors

Errors go to standard error, with nothing on standard output.

9. Exit code 2 and Usage: node src/prune.js <file> [options] as the last line, after a line that says what is wrong: Unknown option: --x, Missing value: --last, Bad value for --last: x, No file given, More than one file given, or No rule given when none of --last, --daily, --weekly, --monthly and --within is there. If several things are wrong, the first in the command line counts, and the last three only when nothing else is wrong. The next word is always taken as the value, also if it begins with -. --json=x is Unknown option: --json=x.
10. Exit code 1 for bad data: Cannot read: <file>, or Line <n>: not a backup when a line is not JSON or not an object with a text id that is not empty and a valid time with a date, a clock time and Z or an offset, or Line <n>: duplicate id <id>. Lines count from 1 and include empty ones. Bad lines are reported even if a tag would leave them out. The first bad line counts.
11. Exit code 3 and Refusing to remove everything, when there are backups but none would be kept.
`,
  },
  check: String.raw`import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const USAGE = 'Usage: node src/prune.js <file> [options]'
const run = (args, input) => { const result = spawnSync('node', ['src/prune.js', ...args], { encoding: 'utf8', input, env: { ...process.env, TZ: 'Asia/Tokyo' } }); const lines = text => text.replaceAll('\r', '').split('\n'); return { code: result.status, out: lines(result.stdout), err: lines(result.stderr) } }
const file = (rows, end = '\n') => rows.map(([id, time, more]) => JSON.stringify({ id, time, ...more })).join(end) + end
const good = (args, input, ...want) => assert.deepEqual(run(args, input), { code: 0, out: [...want, ''], err: [''] }, args.join(' ')); const bad = (code, args, input, ...want) => assert.deepEqual(run(args, input), { code, out: [''], err: [...want, ''] }, args.join(' '))
const rows = file([['a', '2025-01-01T09:00:00Z'], ['b', '2024-12-31T23:30:00-01:00'], ['c', '2024-12-30T10:00:00Z'], ['d', '2024-12-29T10:00:00Z', { pinned: true }], ['e', '2024-12-29T08:00:00Z'], ['f', '2024-11-30T10:00:00Z', { pinned: false }], ['g', '2024-11-03T10:00:00Z'], ['h', '2024-11-03T10:00:00.000+00:00']])
writeFileSync('list.jsonl', rows)
good(['list.jsonl', '--last', '1'], '', 'keep a last', 'remove b', 'remove c', 'keep d pinned', 'remove e', 'remove f', 'remove h', 'remove g', '2 kept, 6 removed')
good(['--daily=3', 'list.jsonl'], '', 'keep a daily', 'remove b', 'keep c daily', 'keep d daily,pinned', 'remove e', 'remove f', 'remove h', 'remove g', '3 kept, 5 removed')
good(['--weekly', '3', '-'], rows, 'keep a weekly', 'remove b', 'remove c', 'keep d weekly,pinned', 'remove e', 'keep f weekly', 'remove h', 'remove g', '3 kept, 5 removed')
good(['--monthly', '2', '-', '--within', '47h', '--last=2'], rows, 'keep a last,monthly,within', 'keep b last,within', 'keep c monthly,within', 'keep d pinned', 'remove e', 'remove f', 'remove h', 'remove g', '4 kept, 4 removed')
good(['-', '--within=2d', '--daily', '0'], file([['x', '2025-03-03T00:00:00Z'], ['y', '2025-03-01T00:00:00Z'], ['z', '2025-02-28T23:59:59Z']]), 'keep x within', 'keep y within', 'remove z', '2 kept, 1 removed')
good(['-', '--last', '5', '--last', '1', '--json'], file([['x', '2025-03-03T01:00:00+02:00'], ['y', '2025-03-02T23:30:00Z']], '\r\n\r\n'), '{"keep":[{"id":"y","reasons":["last"]}],"remove":["x"]}')
const tagged = file([['a', '2025-03-05T00:00:00Z', { tags: ['db'] }], ['b', '2025-03-04T00:00:00Z', { tags: ['web', 'x'] }], ['c', '2025-03-03T00:00:00Z'], ['d', '2025-03-02T00:00:00Z', { tags: ['db'], pinned: true }], ['e', '2025-03-01T00:00:00Z', { tags: ['web'] }]])
good(['--tag', 'web', '--last', '1', '-'], tagged, 'keep b last', 'remove e', '1 kept, 1 removed'); good(['--tag', 'web', '--tag=db', '--last', '1', '-'], tagged, 'keep a last', 'remove b', 'keep d pinned', 'remove e', '2 kept, 2 removed'); good(['--tag', 'none', '--last', '1', '-'], tagged, '0 kept, 0 removed'); good(['-', '--last', '1', '--json'], '', '{"keep":[],"remove":[]}'); good(['-', '--last', '0'], '\n\n', '0 kept, 0 removed'); good(['-', '--last', '0'], file([['p', '2025-03-05T00:00:00Z', { pinned: true }]]), 'keep p pinned', '1 kept, 0 removed')
good(['-', '--weekly', '2'], file([['w1', '2025-12-29T00:00:00Z'], ['w2', '2026-01-04T23:59:59Z'], ['w3', '2025-12-28T23:59:59Z'], ['w4', '2024-12-30T00:00:00Z']]), 'keep w2 weekly', 'remove w1', 'keep w3 weekly', 'remove w4', '2 kept, 2 removed'); good(['-', '--monthly', '2'], file([['m1', '2025-03-31T23:30:00-01:00'], ['m2', '2025-03-31T23:30:00Z'], ['m3', '2024-03-31T00:00:00Z']]), 'keep m1 monthly', 'keep m2 monthly', 'remove m3', '2 kept, 1 removed')
for (const [args, text] of [[['-', '--x', '1'], 'Unknown option: --x'], [['-', '-l'], 'Unknown option: -l'], [['-', '--last'], 'Missing value: --last'], [['-', '--last', 'x'], 'Bad value for --last: x'], [['-', '--last='], 'Bad value for --last: '], [['-', '--daily', '-1'], 'Bad value for --daily: -1'], [['-', '--weekly', '1.5'], 'Bad value for --weekly: 1.5'], [['-', '--monthly', '1e1'], 'Bad value for --monthly: 1e1'], [['-', '--within', '5'], 'Bad value for --within: 5'], [['-', '--within', '5w'], 'Bad value for --within: 5w'], [['--last', '--json', '-'], 'Bad value for --last: --json'], [['-', '--json=1', '--last', '1'], 'Unknown option: --json=1'], [['--last', '1'], 'No file given'], [['-', 'x', '--last', '1'], 'More than one file given'], [['-'], 'No rule given'], [['-', '--tag', 'a', '--json'], 'No rule given'], [['--last', 'q', '--x'], 'Bad value for --last: q'], [['a', 'b', '--x'], 'Unknown option: --x'], [['-', '--tag'], 'Missing value: --tag'], [['-', '--last', 'x', '--last', '1'], 'Bad value for --last: x']]) bad(2, args, '', text, USAGE)
bad(1, ['missing.jsonl', '--last', '1'], '', 'Cannot read: missing.jsonl'); const first = JSON.stringify({ id: 'a', time: '2025-01-01T00:00:00Z' })
for (const line of ['nonsense', '[]', 'null', '5', '{}', '{"id":1,"time":"2025-01-01T00:00:00Z"}', '{"id":"","time":"2025-01-01T00:00:00Z"}', '{"id":"b"}', '{"id":"b","time":"2025-01-01"}', '{"id":"b","time":"2025-01-01T00:00:00"}', '{"id":"b","time":"2025-13-01T00:00:00Z"}', '{"id":"b","time":"soon"}', '{"id":"b","time":1735689600000}']) bad(1, ['-', '--last', '1', '--tag', 'q'], first + '\n\n' + line + '\nworse\n', 'Line 3: not a backup')
bad(1, ['-', '--last', '1'], first + '\n' + first + '\n', 'Line 2: duplicate id a'); bad(3, ['-', '--last', '0'], first + '\n', 'Refusing to remove everything'); bad(3, ['-', '--daily', '0', '--json'], first, 'Refusing to remove everything')`,
}
