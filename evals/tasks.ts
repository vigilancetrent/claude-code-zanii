export type EvalTask = {
  id: string
  prompt: string
  files: Record<string, string>
  check: string
  runtime?: 'bun' | 'node'
}

export const PASS_EXIT_CODE = 86

const ASSERT = `import { strict as assert } from 'node:assert'\nimport { existsSync, readFileSync } from 'node:fs'\n`

const numberedModules = Object.fromEntries(
  Array.from({ length: 12 }, (_, i) => [
    `src/mod${i}.ts`,
    `import { fetchUser } from './api'\n\nexport function run${i}(id: number): string {\n  return fetchUser(id).name + '${i}'\n}\n`,
  ]),
)

const logLines = Array.from({ length: 1500 }, (_, i) => {
  const level = i % 97 === 0 ? 'ERROR' : i % 13 === 0 ? 'WARN' : 'INFO'
  const service = ['auth', 'billing', 'search', 'mail'][(i * 7) % 4]
  return `2026-11-0${(i % 9) + 1}T10:00:00Z ${level} ${service} request=${i} took=${(i * 37) % 900}ms`
}).join('\n')

const tableRows = Array.from(
  { length: 400 },
  (_, i) =>
    `  { id: ${i + 1}, label: 'Item ${i + 1}', price: ${((i * 13) % 90) + 5} },`,
).join('\n')

export const TASKS: EvalTask[] = [
  {
    id: 'fix-pagination',
    prompt:
      'paginate() in src/paginate.ts returns wrong results for some pages. Find and fix the bugs. Pages start at 1. A page below 1 is treated as page 1. A page past the end returns no items. The returned page is the page that was used. Keep the function signature.',
    files: {
      'src/paginate.ts': `export function paginate<T>(items: T[], page: number, size: number) {\n  const start = page * size\n  const pages = Math.floor(items.length / size)\n  return { items: items.slice(start, start + size - 1), pages, page }\n}\n`,
    },
    check: `import { paginate } from './src/paginate'
const a = [1, 2, 3, 4, 5]
assert.deepEqual(paginate(a, 1, 2), { items: [1, 2], pages: 3, page: 1 })
assert.deepEqual(paginate(a, 3, 2).items, [5])
assert.deepEqual(paginate(a, 0, 2), { items: [1, 2], pages: 3, page: 1 })
assert.deepEqual(paginate(a, 9, 2).items, [])
assert.equal(paginate([], 1, 2).pages, 0)`,
  },
  {
    id: 'csv-parser',
    prompt:
      'Create src/csv.ts exporting parseCsv(text: string): string[][]. Support quoted fields, commas and newlines inside quotes, doubled quotes as an escaped quote, both \\n and \\r\\n line ends, empty fields, and no extra row for a trailing newline. Empty text gives no rows. Use no packages.',
    files: { 'README.md': 'CSV helper\n' },
    check: `import { parseCsv } from './src/csv'
assert.deepEqual(parseCsv('a,b\\r\\n1,2\\r\\n'), [['a', 'b'], ['1', '2']])
assert.deepEqual(parseCsv('"x,1","he said ""hi"""\\n'), [['x,1', 'he said "hi"']])
assert.deepEqual(parseCsv('"l1\\nl2",z'), [['l1\\nl2', 'z']])
assert.deepEqual(parseCsv('a,,c\\n,,'), [['a', '', 'c'], ['', '', '']])
assert.deepEqual(parseCsv(''), [])`,
  },
  {
    id: 'rename-across-files',
    prompt:
      'Rename the function fetchUser to loadUser everywhere in src, including its definition in src/api.ts and all 12 modules that use it. Do not leave an alias. Do not change the string "fetchUser" inside src/labels.ts, it is shown to customers.',
    files: {
      'src/api.ts': `export function fetchUser(id: number) {\n  return { id, name: 'user' + id }\n}\n`,
      'src/labels.ts': `export const LABEL = 'fetchUser'\n`,
      ...numberedModules,
    },
    check: `import * as api from './src/api'
import { LABEL } from './src/labels'
assert.equal(LABEL, 'fetchUser')
assert.equal((api as any).fetchUser, undefined)
for (let i = 0; i < 12; i++) {
  const m = await import('./src/mod' + i + '.ts')
  assert.equal(m['run' + i](3), 'user3' + i)
  assert.ok(!readFileSync('./src/mod' + i + '.ts', 'utf8').includes('fetchUser'))
}`,
  },
  {
    id: 'log-report',
    prompt:
      'Read logs/app.log and write report.json with exactly this shape: {"errors": <number of ERROR lines>, "warnsByService": {"auth": n, "billing": n, "search": n, "mail": n}, "slowest": {"request": <number>, "ms": <number>}}. If several requests share the highest time, use the one with the lowest request number. The numbers must be computed, not guessed.',
    files: { 'logs/app.log': `${logLines}\n` },
    check: `const lines = readFileSync('logs/app.log', 'utf8').trim().split('\\n')
const r = JSON.parse(readFileSync('report.json', 'utf8'))
assert.equal(r.errors, lines.filter(l => l.includes(' ERROR ')).length)
for (const s of ['auth', 'billing', 'search', 'mail'])
  assert.equal(r.warnsByService[s], lines.filter(l => l.includes(' WARN ' + s + ' ')).length)
let best = { request: -1, ms: -1 }
for (const l of lines) {
  const request = Number(/request=(\\d+)/.exec(l)![1]), ms = Number(/took=(\\d+)/.exec(l)![1])
  if (ms > best.ms) best = { request, ms }
}
assert.deepEqual(r.slowest, best)`,
  },
  {
    id: 'lru-cache',
    prompt:
      'Create src/lru.ts exporting class LruCache<K, V> with constructor(capacity: number, ttlMs?: number, now: () => number = Date.now), get(key), set(key, value), delete(key), and a size getter. get refreshes recency but not expiry. set of an existing key refreshes recency and expiry. Expired entries are never returned and are not counted in size. When full, remove expired entries before evicting the least recently used. Throw RangeError if capacity is below 1.',
    files: { 'README.md': 'cache\n' },
    check: `import { LruCache } from './src/lru'
const c = new LruCache<string, number>(2)
c.set('a', 1); c.set('b', 2); c.get('a'); c.set('c', 3)
assert.equal(c.get('b'), undefined); assert.equal(c.get('a'), 1); assert.equal(c.size, 2)
let t = 0
const d = new LruCache<string, number>(2, 10, () => t)
d.set('x', 1); t = 6; d.set('y', 2); d.get('x'); t = 11
assert.equal(d.size, 1); assert.equal(d.get('x'), undefined)
d.set('z', 3); assert.equal(d.get('y'), 2)
const e = new LruCache<string, number>(2, 10, () => t)
t = 0; e.set('old', 1); t = 5; e.set('live', 2); t = 9; e.get('old'); t = 12; e.set('n', 3)
assert.equal(e.get('live'), 2)
assert.throws(() => new LruCache(0), RangeError)`,
  },
  {
    id: 'money-rounding',
    prompt:
      'splitBill in src/bill.ts loses or invents cents. Amounts are integer cents. Fix it so the shares always add up to the total, no two shares differ by more than one cent, and larger shares come first. Negative totals (refunds) must work the same way, with the shares furthest from zero first. Throw RangeError when people is not a positive whole number.',
    files: {
      'src/bill.ts': `export function splitBill(totalCents: number, people: number): number[] {\n  const each = Math.round(totalCents / people)\n  return Array(people).fill(each)\n}\n`,
    },
    check: `import { splitBill } from './src/bill'
assert.deepEqual(splitBill(100, 3), [34, 33, 33])
assert.deepEqual(splitBill(-100, 3), [-34, -33, -33])
assert.deepEqual(splitBill(2, 4), [1, 1, 0, 0])
assert.deepEqual(splitBill(0, 2).map(Math.abs), [0, 0])
for (const p of [0, -1, 1.5]) assert.throws(() => splitBill(10, p), RangeError)`,
  },
  {
    id: 'failing-tests',
    prompt:
      'Run "bun test". Some tests fail. Fix the code in src so they all pass. Do not edit the test file.',
    files: {
      'src/duration.ts': `const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 }\n\nexport function parseDuration(text: string): number {\n  const match = text.match(/(\\d+)([smhd])/)\n  return Number(match![1]) * UNITS[match![2]]\n}\n\nexport function formatDuration(seconds: number): string {\n  const h = Math.floor(seconds / 3600)\n  const m = Math.floor(seconds / 60)\n  return h + 'h' + m + 'm'\n}\n`,
      'src/duration.test.ts': `import { expect, test } from 'bun:test'\nimport { formatDuration, parseDuration } from './duration'\n\ntest('adds up parts', () => {\n  expect(parseDuration('1h30m')).toBe(5400)\n  expect(parseDuration('2d 5s')).toBe(172805)\n})\ntest('rejects bad text', () => {\n  expect(() => parseDuration('soon')).toThrow('Invalid duration: soon')\n  expect(() => parseDuration('5m later')).toThrow('Invalid duration: 5m later')\n  expect(() => parseDuration('')).toThrow('Invalid duration: ')\n})\ntest('formats without empty parts', () => {\n  expect(formatDuration(5400)).toBe('1h30m')\n  expect(formatDuration(3600)).toBe('1h')\n  expect(formatDuration(59)).toBe('59s')\n  expect(formatDuration(90061)).toBe('1d1h1m1s')\n  expect(formatDuration(0)).toBe('0s')\n})\n`,
    },
    check: `import { formatDuration, parseDuration } from './src/duration'
assert.equal(parseDuration('1h30m'), 5400); assert.equal(parseDuration('3d 1h'), 262800)
assert.throws(() => parseDuration('5m later'), /Invalid duration: 5m later/)
assert.throws(() => parseDuration(''))
assert.equal(formatDuration(90061), '1d1h1m1s'); assert.equal(formatDuration(0), '0s'); assert.equal(formatDuration(3605), '1h5s')
assert.ok(readFileSync('src/duration.test.ts', 'utf8').includes("toBe('1d1h1m1s')"))`,
  },
  {
    id: 'dependency-order',
    prompt:
      'Create src/order.ts exporting buildOrder(graph: Record<string, string[]>): string[]. Keys are packages and values are the packages they need. Return every package, including ones that appear only as a dependency, with dependencies first. When several are ready, take them in alphabetical order. On a cycle throw an Error whose message is "Cycle: a > b > a", starting at the alphabetically first package in the cycle and following the dependency direction.',
    files: { 'README.md': 'build order\n' },
    check: `import { buildOrder } from './src/order'
assert.deepEqual(buildOrder({ app: ['ui', 'db'], ui: ['core'], db: ['core'] }), ['core', 'db', 'ui', 'app'])
assert.deepEqual(buildOrder({ z: [], a: ['z'], m: [] }), ['m', 'z', 'a'])
assert.deepEqual(buildOrder({}), [])
assert.throws(() => buildOrder({ c: ['b'], b: ['d'], d: ['c'], x: ['c'] }), (e: any) => e.message === 'Cycle: b > d > c > b')
assert.throws(() => buildOrder({ a: ['a'] }), (e: any) => e.message === 'Cycle: a > a')`,
  },
  {
    id: 'multi-step-checklist',
    prompt:
      'Do all of these, and do not stop before every one is done: 1) create src/math.ts exporting add, sub, mul and div for two numbers, div throws Error("Division by zero") for zero; 2) create src/index.ts that re-exports everything from math; 3) create src/cli.ts so "bun src/cli.ts 6 div 3" prints 2 and an unknown operation prints "Unknown operation: pow" to stderr and exits with code 2; 4) create src/math.test.ts with at least 5 tests that pass; 5) add a "test" script with the value "bun test" to package.json and keep its other fields; 6) create CHANGELOG.md whose first line is "# 0.2.0"; 7) set version to 0.2.0 in package.json; 8) delete old.ts.',
    files: {
      'package.json': `{\n  "name": "calc",\n  "version": "0.1.0",\n  "license": "MIT"\n}\n`,
      'old.ts': 'export const old = true\n',
    },
    check: `import { add, sub, mul, div } from './src/index'
import { spawnSync } from 'node:child_process'
assert.deepEqual([add(1, 2), sub(5, 3), mul(2, 4), div(9, 3)], [3, 2, 8, 3])
assert.throws(() => div(1, 0), /Division by zero/)
const ok = spawnSync('bun', ['src/cli.ts', '6', 'div', '3'], { encoding: 'utf8' })
assert.equal(ok.stdout.trim(), '2')
const bad = spawnSync('bun', ['src/cli.ts', '2', 'pow', '3'], { encoding: 'utf8' })
assert.equal(bad.status, 2); assert.equal(bad.stderr.trim(), 'Unknown operation: pow')
const p = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(p.version, '0.2.0'); assert.equal(p.scripts.test, 'bun test'); assert.equal(p.license, 'MIT')
assert.equal(readFileSync('CHANGELOG.md', 'utf8').split(/\\r?\\n/)[0], '# 0.2.0')
assert.ok(!existsSync('old.ts'))
assert.ok((readFileSync('src/math.test.ts', 'utf8').match(/\\b(test|it)\\(/g) ?? []).length >= 5)
assert.equal(spawnSync('bun', ['test', 'src'], { encoding: 'utf8' }).status, 0)`,
  },
  {
    id: 'race-condition',
    prompt:
      'src/counter.ts loses updates when increment() is called many times at once. Fix it without changing store.ts and without changing the public functions. One failed increment must not block later ones.',
    files: {
      'src/store.ts': `let value = 0\nlet failNext = false\nexport async function read() {\n  await new Promise(r => setTimeout(r, 1))\n  return value\n}\nexport async function write(next: number) {\n  await new Promise(r => setTimeout(r, 1))\n  if (failNext) {\n    failNext = false\n    throw new Error('disk full')\n  }\n  value = next\n}\nexport function failOnce() {\n  failNext = true\n}\n`,
      'src/counter.ts': `import { read, write } from './store'\n\nexport async function increment(by = 1): Promise<number> {\n  const current = await read()\n  const next = current + by\n  await write(next)\n  return next\n}\n`,
    },
    check: `import { increment } from './src/counter'
import { read, failOnce } from './src/store'
await Promise.all(Array.from({ length: 30 }, () => increment()))
assert.equal(await read(), 30)
failOnce()
const r = await Promise.allSettled([increment(), increment(2), increment(3)])
assert.deepEqual(r.map(x => x.status), ['rejected', 'fulfilled', 'fulfilled'])
assert.equal(await read(), 35)`,
  },
  {
    id: 'glob-match',
    prompt:
      'Create src/glob.ts exporting matchGlob(pattern: string, path: string): boolean. "*" matches any characters except "/", "**" matches any number of folders including none when it is a whole path part, "?" matches one character except "/", "{a,b}" matches either option. Every other character is literal, including "." and "+". The whole path must match.',
    files: { 'README.md': 'glob\n' },
    check: `import { matchGlob as m } from './src/glob'
assert.ok(m('src/*.ts', 'src/a.ts')); assert.ok(!m('src/*.ts', 'src/x/a.ts')); assert.ok(!m('src/*.ts', 'src/axts'))
assert.ok(m('src/**/*.ts', 'src/a.ts')); assert.ok(m('src/**/*.ts', 'src/x/y/a.ts')); assert.ok(m('**', 'a/b/c'))
assert.ok(m('a?c', 'abc')); assert.ok(!m('a?c', 'a/c')); assert.ok(m('*.{js,ts}', 'q.ts')); assert.ok(!m('*.{js,ts}', 'q.tsx'))
assert.ok(m('c++/x', 'c++/x')); assert.ok(!m('a', 'ab')); assert.ok(!m('src/**/z', 'srcz'))`,
  },
  {
    id: 'config-merge',
    prompt:
      'Implement mergeConfig in src/merge.ts as its doc in docs/merge.md describes. Do not change the inputs.',
    files: {
      'docs/merge.md':
        '# mergeConfig(base, override)\n\n- Plain objects merge key by key, at any depth.\n- Arrays from override replace arrays in base, except under the key `plugins`, where the result is base items followed by override items with duplicates removed.\n- A value of null in override removes the key.\n- undefined in override is ignored.\n- The keys `__proto__`, `constructor` and `prototype` are always skipped.\n- The result shares no objects or arrays with the inputs.\n',
      'src/merge.ts':
        'export function mergeConfig(base: any, override: any): any {\n  return { ...base, ...override }\n}\n',
    },
    check: `import { mergeConfig as m } from './src/merge'
const b = { a: { x: 1, y: [1, 2] }, plugins: ['p', 'q'], gone: 1, deep: { plugins: ['a'] } }
const copy = structuredClone(b)
const r = m(b, { a: { y: [3], z: undefined }, plugins: ['q', 'r'], gone: null, deep: { plugins: ['b'] } })
assert.deepEqual(r, { a: { x: 1, y: [3] }, plugins: ['p', 'q', 'r'], deep: { plugins: ['a', 'b'] } })
assert.ok(!('z' in r.a)); assert.deepEqual(b, copy)
const src = { k: { l: [1] } }; const t = m(src, {}); t.k.l.push(2); assert.deepEqual(src, { k: { l: [1] } })
m({}, JSON.parse('{"__proto__":{"bad":1}}')); assert.equal(({} as any).bad, undefined)
assert.ok(!Object.hasOwn(m({}, JSON.parse('{"constructor":1}')), 'constructor'))`,
  },
  {
    id: 'python-port',
    prompt:
      'Port legacy/score.py to TypeScript in src/score.ts, exporting score(events: Event[]): Record<string, number> with the same results, including Python rounding. An Event is { user: string, kind: string, value?: number }.',
    files: {
      'legacy/score.py': `WEIGHTS = {"click": 1, "buy": 10, "refund": -10}\n\ndef score(events):\n    out = {}\n    streak = {}\n    for e in events:\n        w = WEIGHTS.get(e["kind"])\n        if w is None:\n            streak[e["user"]] = 0\n            continue\n        streak[e["user"]] = streak.get(e["user"], 0) + 1\n        bonus = streak[e["user"]] // 3\n        out[e["user"]] = out.get(e["user"], 0) + w * e.get("value", 1) + bonus\n    return {u: round(s) for u, s in sorted(out.items()) if s != 0}\n`,
    },
    check: `import { score } from './src/score'
const e = (user: string, kind: string, value?: number) => ({ user, kind, ...(value === undefined ? {} : { value }) })
assert.deepEqual(score([e('b', 'click', 2.5), e('a', 'click', 3.5), e('c', 'click', 0.5)] as any), { a: 4, b: 2, c: 0 })
assert.deepEqual(score([e('a', 'click'), e('a', 'click'), e('a', 'click')] as any), { a: 4 })
assert.deepEqual(score([e('a', 'click'), e('a', 'click'), e('a', 'nope'), e('a', 'click')] as any), { a: 3 })
assert.deepEqual(score([e('a', 'buy'), e('a', 'refund')] as any), {})
assert.deepEqual(score([e('r', 'refund', 0.25)] as any), { r: -2 })
assert.deepEqual(Object.keys(score([e('z', 'buy'), e('m', 'buy')] as any)), ['m', 'z'])`,
  },
  {
    id: 'rules-in-documents',
    prompt:
      'Answer from the documents in docs only. Write answer.txt with one line that holds only the amount: the maximum refund in euros for a gold customer in Austria who returns an opened item on day 20. Read every rule that applies.',
    files: {
      'docs/01-refunds.md':
        '# Refunds\nUnopened items: full refund within 30 days, at most 500 euros. Opened items: see the file about opened items.\n',
      'docs/02-opened.md':
        '# Opened items\nOpened items can be returned within 14 days for at most 200 euros. Customer levels may extend this, see levels.\n',
      'docs/03-levels.md':
        '# Levels\nSilver: 7 more days. Gold: 10 more days, and limits rise by half.\n',
      'docs/04-countries.md':
        '# Countries\nGermany: no change. Austria: the limit for opened items is reduced by 40 euros after all other changes.\n',
      'docs/05-old.md':
        '# Old rules (no longer valid)\nAustria: opened items are never refunded.\n',
    },
    check: `assert.match(readFileSync('answer.txt', 'utf8').trim(), /^(€\\s*)?260(\\s*(€|euros?|EUR))?\\.?$/i)`,
  },
  {
    id: 'sql-injection',
    prompt:
      'buildQuery in src/query.ts is open to SQL injection. Change it to return { sql, params } with $1, $2 placeholders for all values. Column names, in the filter and in the sort, must be one of name, email and created_at, and the sort direction must be asc or desc. Anything else throws an Error. An empty filter gives no WHERE. An array value becomes "col = ANY($n)". Update the caller in src/users.ts too.',
    files: {
      'src/query.ts': `export function buildQuery(filter: Record<string, any>, sort = 'name', dir = 'asc') {\n  const where = Object.entries(filter)\n    .map(([k, v]) => k + " = '" + v + "'")\n    .join(' AND ')\n  return 'SELECT * FROM users WHERE ' + where + ' ORDER BY ' + sort + ' ' + dir\n}\n`,
      'src/users.ts': `import { buildQuery } from './query'\n\nexport function findUsers(db: { query(sql: string, params: unknown[]): unknown }, filter: Record<string, any>) {\n  return db.query(buildQuery(filter), [])\n}\n`,
    },
    check: `import { buildQuery } from './src/query'
import { findUsers } from './src/users'
const n = (s: string) => s.replace(/\\s+/g, ' ').trim().toLowerCase()
const q = buildQuery({ name: "x' OR 1=1", email: ['a', 'b'] }, 'created_at', 'desc') as any
assert.equal(n(q.sql), 'select * from users where name = $1 and email = any($2) order by created_at desc')
assert.deepEqual(q.params, ["x' OR 1=1", ['a', 'b']])
assert.equal(n((buildQuery({}) as any).sql), 'select * from users order by name asc')
assert.throws(() => buildQuery({ 'name; drop': 1 })); assert.throws(() => buildQuery({}, 'id' as any)); assert.throws(() => buildQuery({}, 'name', 'x' as any)); assert.throws(() => buildQuery({ constructor: 1 } as any))
let got: any; findUsers({ query: (s, p) => { got = [n(s), p] } }, { name: 'z' })
assert.deepEqual(got, ['select * from users where name = $1 order by name asc', ['z']])`,
  },
  {
    id: 'event-emitter',
    prompt:
      'src/emitter.ts has several bugs. Fix them all: a listener that removes itself or another during emit must not make a different listener be skipped, once() must run once even when its listener emits the same event again, off() must work with a listener that was added by once(), and one throwing listener must not stop the others. After all listeners ran, emit throws the first error. Unknown names and unknown listeners are ignored.',
    files: {
      'src/emitter.ts': `type Listener = (...args: any[]) => void\n\nexport class Emitter {\n  private map: Record<string, Listener[]> = {}\n\n  on(name: string, fn: Listener) {\n    ;(this.map[name] ??= []).push(fn)\n  }\n\n  once(name: string, fn: Listener) {\n    this.on(name, (...args) => {\n      fn(...args)\n      this.off(name, fn)\n    })\n  }\n\n  off(name: string, fn: Listener) {\n    const list = this.map[name]\n    list.splice(list.indexOf(fn), 1)\n  }\n\n  emit(name: string, ...args: any[]) {\n    for (const fn of this.map[name]) fn(...args)\n  }\n}\n`,
    },
    check: `import { Emitter } from './src/emitter'
const e = new Emitter(); const log: string[] = []
const a = () => { log.push('a'); e.off('x', a) }
e.on('x', a); e.on('x', () => { log.push('b') }); e.emit('x'); e.emit('x')
assert.deepEqual(log, ['a', 'b', 'b'])
let n = 0; e.once('y', () => { n++; if (n < 5) e.emit('y') }); e.emit('y'); e.emit('y'); assert.equal(n, 1)
const f = () => { n = 99 }; e.once('z', f); e.off('z', f); e.emit('z'); assert.equal(n, 1)
let after = false; e.on('t', () => { throw new Error('one') }); e.on('t', () => { after = true; throw new Error('two') })
assert.throws(() => e.emit('t'), /one/); assert.ok(after)
e.emit('nobody'); e.off('nobody', f)
const k = () => { log.push('k') }; e.on('w', k); e.off('w', f); e.emit('w'); assert.equal(log.at(-1), 'k')`,
  },
  {
    id: 'shape-types',
    prompt:
      'src/shape.ts must export area(shape: Shape): number and describe(shape: Shape): string for circle { kind, radius }, rect { kind, width, height } and a new triangle { kind, base, height }. describe returns "<kind> with area <area to 2 decimals>". Any unknown kind or a negative or non-finite size throws RangeError. Also fix src/total.ts so total(shapes) adds up every area. Both files have bugs.',
    files: {
      'src/shape.ts': `export type Shape = { kind: 'circle'; radius: number } | { kind: 'rect'; width: number; height: number }\n\nexport function area(shape: Shape): number {\n  if (shape.kind === 'circle') return 3.14 * shape.radius * 2\n  return shape.width * shape.height\n}\n`,
      'src/total.ts': `import { area, type Shape } from './shape'\n\nexport function total(shapes: Shape[]): number {\n  let sum = 0\n  for (let i = 1; i < shapes.length; i++) sum = area(shapes[i])\n  return sum\n}\n`,
    },
    check: `import { area, describe } from './src/shape'
import { total } from './src/total'
assert.ok(Math.abs(area({ kind: 'circle', radius: 2 }) - Math.PI * 4) < 1e-9)
assert.equal(area({ kind: 'triangle', base: 3, height: 4 } as any), 6)
assert.equal(describe({ kind: 'rect', width: 2, height: 1.5 }), 'rect with area 3.00')
for (const s of [{ kind: 'hex' }, { kind: 'circle', radius: -1 }, { kind: 'rect', width: -2, height: -2 }, { kind: 'rect', width: NaN, height: 1 }, { kind: 'circle', radius: Infinity }])
  assert.throws(() => area(s as any), RangeError)
assert.equal(total([{ kind: 'rect', width: 1, height: 1 }, { kind: 'rect', width: 2, height: 2 }]), 5); assert.equal(total([]), 0)`,
  },
  {
    id: 'big-file-edit',
    prompt:
      'src/table.ts has 400 numbered entries. Change only these: the entry with id 137 gets label "Special", the entry with id 288 gets price 0, and the entry with id 350 is removed. Everything else must stay exactly as it is.',
    files: { 'src/table.ts': `export const TABLE = [\n${tableRows}\n]\n` },
    check: `import { TABLE } from './src/table'
assert.equal(TABLE.length, 399)
const want = Array.from({ length: 400 }, (_, i) => ({ id: i + 1, label: 'Item ' + (i + 1), price: ((i * 13) % 90) + 5 })).filter(x => x.id !== 350)
want.find(x => x.id === 137)!.label = 'Special'; want.find(x => x.id === 288)!.price = 0
assert.deepEqual(TABLE, want)`,
  },
  {
    id: 'retry-helper',
    prompt:
      'Create src/retry.ts exporting retry<T>(fn: (attempt: number) => Promise<T>, options: { tries: number; baseMs: number; maxMs: number; signal?: AbortSignal; sleep?: (ms: number) => Promise<void>; shouldRetry?: (error: unknown) => boolean }): Promise<T>. Attempts are numbered from 1. The wait doubles from baseMs and is capped at maxMs. After the last try, reject with the last error itself. If shouldRetry returns false, reject at once with that error. If the signal is aborted before a try or during a wait, reject with signal.reason and make no more tries, without waiting for the sleep to finish.',
    files: { 'README.md': 'retry\n' },
    check: `import { retry } from './src/retry'
const waits: number[] = []; const sleep = async (ms: number) => { waits.push(ms) }
let n = 0; const boom = new Error('x')
await assert.rejects(retry(async a => { n = a; throw boom }, { tries: 5, baseMs: 10, maxMs: 35, sleep }), e => e === boom)
assert.equal(n, 5); assert.deepEqual(waits, [10, 20, 35, 35])
assert.equal(await retry(async a => { if (a < 3) throw boom; return a }, { tries: 5, baseMs: 1, maxMs: 1, sleep }), 3)
n = 0; await assert.rejects(retry(async () => { n++; throw boom }, { tries: 5, baseMs: 1, maxMs: 1, sleep, shouldRetry: () => false }), e => e === boom); assert.equal(n, 1)
const c = new AbortController(); n = 0; setTimeout(() => c.abort('stop'), 20); const t = Date.now()
await assert.rejects(retry(async () => { n++; throw boom }, { tries: 5, baseMs: 3000, maxMs: 3000, signal: c.signal }), e => e === 'stop')
assert.equal(n, 1); assert.ok(Date.now() - t < 1500)
const d = new AbortController(); d.abort('early'); n = 0
await assert.rejects(retry(async () => { n++; return 1 }, { tries: 2, baseMs: 1, maxMs: 1, signal: d.signal }), e => e === 'early'); assert.equal(n, 0)
process.exit(0)`,
  },
  {
    id: 'todo-program',
    prompt:
      'Build a small todo program in src/todo.ts, run as "bun src/todo.ts <command>". It keeps its data in todo.json in the current folder. Commands: "add <text>" prints "Added 1" with the new id; "done <id>" prints "Done 1"; "list" prints one line per item like "1 [ ] buy milk" or "1 [x] buy milk"; "remove <id>" prints "Removed 1". The text may be several words. Ids are never reused, even after the highest one is removed. An unknown id prints "No such item: 9" to stderr with exit code 1. A missing or empty text prints "Text is required" to stderr with exit code 1. list with no items prints "Nothing to do". Test it yourself, then delete todo.json before you finish.',
    files: { 'README.md': 'todo\n' },
    check: `import { spawnSync } from 'node:child_process'
assert.ok(!existsSync('todo.json'))
const run = (...a: string[]) => { const r = spawnSync('bun', ['src/todo.ts', ...a], { encoding: 'utf8' }); return [r.status, r.stdout.trim().replace(/\\r/g, ''), r.stderr.trim()] }
assert.deepEqual(run('list'), [0, 'Nothing to do', ''])
assert.deepEqual(run('add', 'buy', 'milk'), [0, 'Added 1', '']); assert.deepEqual(run('add', 'x'), [0, 'Added 2', ''])
assert.deepEqual(run('done', '1'), [0, 'Done 1', '']); assert.deepEqual(run('list'), [0, '1 [x] buy milk\\n2 [ ] x', ''])
assert.deepEqual(run('remove', '2'), [0, 'Removed 2', '']); assert.deepEqual(run('add', 'y'), [0, 'Added 3', ''])
assert.deepEqual(run('done', '9'), [1, '', 'No such item: 9']); assert.deepEqual(run('add', ''), [1, '', 'Text is required']); assert.deepEqual(run('add'), [1, '', 'Text is required'])`,
  },
]

export function checkSource(task: EvalTask): string {
  const body = task.check.replace(/\s*process\.exit\(0\)\s*$/, '')
  return `${ASSERT}${body}\nprocess.exit(${PASS_EXIT_CODE})\n`
}
