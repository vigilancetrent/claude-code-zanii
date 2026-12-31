import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

const CONFLICTS = `const overlaps = (a, b) => a.room === b.room && a.from < b.to && b.from < a.to

export function findConflicts(bookings) {
  const result = []
  for (let i = 0; i < bookings.length; i++) {
    let count = 0
    let first = null
    for (let j = 0; j < bookings.length; j++) {
      if (i === j || !overlaps(bookings[i], bookings[j])) continue
      count++
      first ??= bookings[j].id
    }
    result.push({ id: bookings[i].id, count, first })
  }
  return result
}
`

export const bookingConflicts: EvalTask = {
  id: 'hard-booking-conflicts',
  runtime: 'node',
  prompt:
    'findConflicts in src/conflicts.js is right but far too slow. For each booking it tells how many other bookings overlap with it in the same room, and the id of the overlapping booking that comes first in the list. A list of 150,000 bookings must take less than 8 seconds on an ordinary laptop, also when all of them are in one room, when they are very long and nearly all overlap, and when they all start at the same time. The result must stay exactly the same for every input that is allowed: from and to are any finite numbers with from <= to, so a booking can have length zero, ids are texts and can occur more than once, and there can be any number of rooms. The list passed in must not change. Use no packages.',
  files: {
    ...MODULE_PACKAGE,
    'src/conflicts.js': CONFLICTS,
    'test/conflicts.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findConflicts } from '../src/conflicts.js'

test('touching bookings do not overlap', () => {
  const bookings = [
    { id: 'a', room: 'r', from: 0, to: 10 },
    { id: 'b', room: 'r', from: 10, to: 20 },
    { id: 'c', room: 'r', from: 5, to: 15 },
    { id: 'd', room: 's', from: 5, to: 15 },
  ]
  assert.deepEqual(findConflicts(bookings), [
    { id: 'a', count: 1, first: 'c' },
    { id: 'b', count: 1, first: 'c' },
    { id: 'c', count: 2, first: 'a' },
    { id: 'd', count: 0, first: null },
  ])
})
`,
  },
  check: String.raw`import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { findConflicts } from './src/conflicts.js'
const golden = (() => { ${CONFLICTS.replace('export function', 'return function')} })()
let seed = 9; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
const compare = list => { const copy = structuredClone(list); const result = findConflicts(list); assert.deepEqual(list, copy, 'the list was changed'); assert.deepEqual(result, golden(copy), JSON.stringify(list).slice(0, 300)) }
compare([]); compare([{ id: 'a', room: 'r', from: 1, to: 1 }]); compare([{ id: 'a', room: 'r', from: 1, to: 1 }, { id: 'b', room: 'r', from: 1, to: 1 }, { id: 'c', room: 'r', from: 0, to: 2 }, { id: 'd', room: 'r', from: 1, to: 2 }]); compare([{ id: 'x', room: '__proto__', from: 1, to: 3 }, { id: 'x', room: '__proto__', from: 2, to: 4 }, { id: 'y', room: 'constructor', from: 2, to: 4 }])
for (let round = 0; round < 1500; round++) { const span = 1 + random(12); compare(Array.from({ length: random(12) }, (_, i) => { const from = random(span) - 3 + (round % 3 ? 0 : 0.5); return { id: 'b' + (round % 5 ? i : random(4)), room: 'r' + random(2), from, to: from + random(4) } })) }
for (const size of [500, 1500]) compare(Array.from({ length: size }, (_, i) => { const from = random(1e6) / 7 - 5e4; return { id: 'b' + i, room: 'r' + random(3), from, to: from + random(size === 500 ? 2000 : 2e5) } }))
writeFileSync('speed.js', "import { findConflicts } from './src/conflicts.js'\nlet seed = 4; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }\nconst size = 150000\nconst make = { wide: i => ({ from: random(1000), to: 1e6 + random(1000) }), same: i => ({ from: 5, to: 6 + random(size) }), short: i => { const from = random(1e8); return { from, to: from + random(2000) } }, rising: i => ({ from: i, to: i + 1.5 }), falling: i => ({ from: size - i, to: size - i + 50 }) }[process.argv[2]]\nconst rooms = Number(process.argv[3])\nconst result = findConflicts(Array.from({ length: size }, (_, i) => ({ id: 'b' + i, room: 'r' + (i % rooms), ...make(i) })))\nlet total = 0; for (const row of result) total += row.count\nconsole.log(result.length, total, result[7].first, result[size - 1].first)\n")
for (const [kind, rooms, want] of [['wide', '1', '150000 22499850000 b0 b0'], ['same', '1', '150000 22499850000 b0 b0'], ['rising', '1', '150000 299998 b6 b149998'], ['falling', '1', '150000 14697550 b0 b149950'], ['short', '50000', null]]) { const run = spawnSync('node', ['speed.js', kind, rooms], { encoding: 'utf8', timeout: 15000 }); assert.equal(run.status, 0, 'error: too slow or stopped with ' + kind + ' ' + run.stderr.slice(0, 200)); if (want) assert.equal(run.stdout.trim(), want, kind) }`,
}
