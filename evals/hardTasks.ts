import { PROJECT_TASKS } from './hard'
import type { EvalTask } from './tasks'

const inventoryModules = Object.fromEntries(
  Array.from({ length: 25 }, (_, i) => [
    `src/reports/report${String(i).padStart(2, '0')}.ts`,
    `import { formatPrice } from '../${i % 5 === 3 ? 'legacy/money' : 'money'}'\n\nexport function title${i}(cents: number) {\n  return 'Report ${i}: ' + formatPrice(cents${i % 7 === 2 ? ' / 100' : ''})\n}\n`,
  ]),
)

export const HARD_TASKS: EvalTask[] = [
  {
    id: 'hard-expression-language',
    prompt:
      'Create src/calc.ts exporting evaluate(source: string, variables?: Record<string, number>): number. Support numbers with decimals, + - * / %, ** (right to left), unary minus and plus, brackets, comparisons (< <= > >= == !=, giving 1 or 0), && and || (giving 1 or 0, and not evaluating the right side when it is not needed), the conditional a ? b : c, variables, and the functions min, max (one or more arguments), abs, floor and sqrt. Precedence is as in JavaScript, and like in JavaScript -2 ** 2 is an error. Division or modulo by zero throws Error("Division by zero at <n>") where n is the 1-based position of the operator. An unknown name throws Error("Unknown name <x> at <n>"). Any other bad input throws an Error whose message starts with "Syntax error at <n>". Do not use eval or Function.',
    files: { 'README.md': 'calculator\n' },
    check: `import { evaluate as e } from './src/calc'
const source = readFileSync('src/calc.ts', 'utf8'); assert.ok(!/\\beval\\s*\\(|new Function|\\bFunction\\(/.test(source))
for (const [text, want] of [['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['2 ** 3 ** 2', 512], ['(-2) ** 2', 4], ['-3 + +5', 2], ['7 % 4 * 2', 6], ['1 < 2 == 1', 1], ['1 || 1 / 0', 1], ['0 && 1 / 0', 0], ['5 && 3', 1], ['0 ? 1 : 0 ? 2 : 3', 3], ['1 ? 2 : 1 / 0', 2], ['min(3, 1, 2) + max(4)', 5], ['abs(-3) + floor(2.9) + sqrt(16)', 9], ['0.5 + 1.25', 1.75], ['1 + 2 > 2 && 3 != 4', 1], ['2 ** -1', 0.5]] as const)
  assert.equal(e(text), want, text)
assert.equal(e('a * b_2', { a: 3, b_2: 4 }), 12)
assert.throws(() => e('4 / (2 - 2)'), /^Error: Division by zero at 3$/); assert.throws(() => e('4 % 0'), /Division by zero at 3$/)
assert.throws(() => e('1 + foo'), /^Error: Unknown name foo at 5$/); assert.throws(() => e('constructor'), /Unknown name constructor at 1/)
for (const bad of ['', '1 +', '(1', '1 2', '-2 ** 2', '1 ? 2', 'min()', '1..2', '3 $ 4', '1 = 1']) assert.throws(() => e(bad), /^Error: Syntax error at \\d+/, bad)`,
  },
  {
    id: 'hard-hidden-units-bug',
    prompt:
      'Customers report that some report titles show a price that is 100 times too small, and some show the wrong currency format. The right format is euros with a dot for thousands and a comma for cents, for example "1.234,50 EUR", from an amount in cents. Negative amounts look like "-12,00 EUR". Find every cause in src and fix it at the source. Remove code that is no longer needed afterwards. Report function names and signatures must stay the same.',
    files: {
      'src/money.ts': `export function formatPrice(cents: number): string {\n  const value = (cents / 100).toFixed(2).replace('.', ',')\n  return value.replace(/\\B(?=(\\d{3})+(?!\\d))/g, '.') + ' EUR'\n}\n`,
      'src/legacy/money.ts': `export function formatPrice(cents: number): string {\n  return 'EUR ' + (cents / 100).toFixed(2)\n}\n`,
      'src/index.ts': `export * from './money'\n`,
      ...inventoryModules,
    },
    check: `for (let i = 0; i < 25; i++) {
  const m = await import('./src/reports/report' + String(i).padStart(2, '0') + '.ts')
  assert.equal(m['title' + i](123450), 'Report ' + i + ': 1.234,50 EUR'); assert.equal(m['title' + i](-1200), 'Report ' + i + ': -12,00 EUR')
  assert.equal(m['title' + i](123456789), 'Report ' + i + ': 1.234.567,89 EUR'); assert.equal(m['title' + i](5), 'Report ' + i + ': 0,05 EUR')
}
assert.ok(!existsSync('src/legacy/money.ts'))`,
  },
  {
    id: 'hard-job-queue',
    prompt:
      'Create src/queue.ts exporting class JobQueue with constructor(options: { concurrency: number; now?: () => number }). add<T>(job: { id: string; run: (signal: AbortSignal) => Promise<T>; priority?: number; after?: string[]; timeoutMs?: number }): Promise<T> resolves or rejects with the job result. Rules: at most concurrency jobs run at once; a higher priority starts first and equal priorities start in the order they were added; a job waits until every job in after has succeeded, and those may be added later; if a job it waits for fails or is cancelled, it rejects with Error("Dependency failed: <id>") without running, and so do the jobs that wait for it; adding an id twice throws Error("Duplicate job: <id>"); a dependency cycle rejects every job in the cycle with Error("Dependency cycle: <id>") using the id of the job whose add closed the cycle; after timeoutMs of running the signal is aborted and the job rejects with Error("Timeout: <id>") and its place is free at once; cancel(id: string): boolean rejects a waiting or running job with Error("Cancelled: <id>") and aborts its signal, and returns false for finished or unknown jobs; idle(): Promise<void> resolves when nothing is running or able to run.',
    files: { 'README.md': 'queue\n' },
    check: `import { JobQueue } from './src/queue'
const wait = (ms: number) => new Promise(r => setTimeout(r, ms)); const fails = (p: Promise<any>, m: string) => assert.rejects(p, (e: any) => { assert.equal(e.message, m); return true })
{ const q = new JobQueue({ concurrency: 1 }); const log: string[] = []; const job = (id: string, priority?: number) => q.add({ id, priority, run: async () => { log.push(id); await wait(2); return id } })
  const first = q.add({ id: 'first', run: () => wait(15) }); await wait(3); const all = [job('b'), job('c', 5), job('d', 5)]; assert.deepEqual(await Promise.all([first, ...all]), [undefined, 'b', 'c', 'd']); assert.deepEqual(log, ['c', 'd', 'b']) }
{ const q = new JobQueue({ concurrency: 2 }); let running = 0, most = 0; await Promise.all(Array.from({ length: 9 }, (_, i) => q.add({ id: 'j' + i, run: async () => { most = Math.max(most, ++running); await wait(3); running-- } }))); assert.equal(most, 2) }
{ const q = new JobQueue({ concurrency: 3 }); const log: string[] = []; const late = q.add({ id: 'late', after: ['early'], run: async () => { log.push('late') } }); await wait(5); assert.deepEqual(log, []); await q.add({ id: 'early', run: async () => { log.push('early') } }); await late; assert.deepEqual(log, ['early', 'late'])
  assert.throws(() => q.add({ id: 'late', run: async () => 1 }), /Duplicate job: late/) }
{ const q = new JobQueue({ concurrency: 1 }); const x = q.add({ id: 'x', run: async () => { throw new Error('bad') } }); const y = q.add({ id: 'y', after: ['x'], run: async () => 1 }); const z = q.add({ id: 'z', after: ['y'], run: async () => 1 }); await Promise.all([fails(x, 'bad'), fails(y, 'Dependency failed: x'), fails(z, 'Dependency failed: y')]) }
{ const q = new JobQueue({ concurrency: 1 }); const a = q.add({ id: 'a', after: ['c'], run: async () => 1 }); const b = q.add({ id: 'b', after: ['a'], run: async () => 1 }); const c = q.add({ id: 'c', after: ['b'], run: async () => 1 }); await Promise.all([a, b, c].map(p => fails(p, 'Dependency cycle: c'))); assert.equal(await q.add({ id: 'ok', run: async () => 7 }), 7) }
{ const q = new JobQueue({ concurrency: 1 }); let aborted = false; const slow = q.add({ id: 's', timeoutMs: 10, run: signal => new Promise(() => signal.addEventListener('abort', () => { aborted = true })) }); const next = q.add({ id: 'n', run: async () => 'next' }); await fails(slow, 'Timeout: s'); assert.ok(aborted); assert.equal(await next, 'next') }
{ const q = new JobQueue({ concurrency: 1 }); let aborted = false; const r = q.add({ id: 'r', run: signal => new Promise(() => signal.addEventListener('abort', () => { aborted = true })) }); const w = q.add({ id: 'w', run: async () => 1 }); await wait(2); assert.equal(q.cancel('w'), true); assert.equal(q.cancel('r'), true); await Promise.all([fails(r, 'Cancelled: r'), fails(w, 'Cancelled: w')]); assert.ok(aborted); assert.equal(q.cancel('r'), false); assert.equal(q.cancel('zz'), false); await q.idle() }
process.exit(0)`,
  },
  {
    id: 'hard-incremental-spec',
    prompt:
      'Read docs/spec.md and docs/changes.md, then build src/tax.ts from them. Where they disagree, changes.md wins, and inside changes.md a later entry wins over an earlier one. Export computeInvoice(input) as described. Write tests for the rules in src/tax.test.ts and make them pass.',
    files: {
      'docs/spec.md':
        '# Invoice tax\n\ncomputeInvoice(input: { country: string; business: boolean; vatId?: string; lines: { cents: number; quantity: number; category: "standard" | "food" | "book" | "service"; discountPercent?: number }[]; shippingCents?: number }) returns { netCents, taxCents, totalCents, taxByRate } where taxByRate maps the rate in percent, as text, to tax cents.\n\n1. The net of a line is cents * quantity, less discountPercent. Round each line half up to whole cents.\n2. Rates in percent: DE standard 19, food 7, book 7, service 19. AT standard 20, food 10, book 10, service 20. FR standard 20, food 5.5, book 5.5, service 20.\n3. Shipping is net and has the standard rate.\n4. A business from another country than DE with a vatId pays no tax (rate "0").\n5. Tax is worked out per line and rounded half up.\n6. An unknown country throws Error("Unknown country: <code>").\n7. Rates without any net amount do not appear in taxByRate.\n',
      'docs/changes.md':
        '# Changes\n\n- 2025-02: Tax is no longer rounded per line. Add up the net per rate first, then work out the tax per rate and round half up.\n- 2025-05: Shipping is split over the rates of the lines in proportion to their net amounts. Round each share half up, and the rate with the largest net takes the difference, or the higher rate if they are equal. If there are no lines or all nets are zero, shipping has the standard rate.\n- 2025-06: Books in AT now have 5 percent.\n- 2025-08: discountPercent above 50 is treated as 50.\n- 2025-09: Correction to 2025-08: the limit is 60, and it does not apply to service.\n- 2025-11: Rule 4 needs a vatId that starts with the country code. Otherwise the normal tax applies.\n',
    },
    check: `import { computeInvoice as c } from './src/tax'
import { spawnSync } from 'node:child_process'
const line = (cents: number, quantity = 1, category = 'standard', discountPercent?: number) => ({ cents, quantity, category, discountPercent }) as any
assert.deepEqual(c({ country: 'DE', business: false, lines: [line(1000, 2), line(333, 1, 'food')] }), { netCents: 2333, taxCents: 403, totalCents: 2736, taxByRate: { 19: 380, 7: 23 } })
assert.deepEqual(c({ country: 'DE', business: false, lines: [line(3), line(3), line(3)] }).taxByRate, { 19: 2 })
assert.deepEqual(c({ country: 'AT', business: false, lines: [line(1000, 1, 'book')] }).taxByRate, { 5: 50 })
assert.equal(c({ country: 'DE', business: false, lines: [line(1000, 1, 'standard', 90)] }).netCents, 400); assert.equal(c({ country: 'DE', business: false, lines: [line(1000, 1, 'service', 90)] }).netCents, 100)
assert.deepEqual(c({ country: 'AT', business: true, vatId: 'ATU1', lines: [line(1000)], shippingCents: 100 }), { netCents: 1100, taxCents: 0, totalCents: 1100, taxByRate: { 0: 0 } })
assert.equal(c({ country: 'AT', business: true, vatId: 'DE1', lines: [line(1000)] }).taxCents, 200); assert.equal(c({ country: 'DE', business: true, vatId: 'DE1', lines: [line(1000)] }).taxCents, 190)
assert.deepEqual(c({ country: 'DE', business: false, lines: [line(1000), line(1000, 1, 'food')], shippingCents: 101 }), { netCents: 2101, taxCents: 274, totalCents: 2375, taxByRate: { 19: 200, 7: 74 } })
assert.deepEqual(c({ country: 'FR', business: false, lines: [], shippingCents: 500 }).taxByRate, { 20: 100 }); assert.deepEqual(c({ country: 'FR', business: false, lines: [line(1000, 1, 'food')] }).taxByRate, { 5.5: 55 })
assert.throws(() => c({ country: 'XX', business: false, lines: [] }), /Unknown country: XX/)
assert.equal(spawnSync('bun', ['test', 'src'], { encoding: 'utf8' }).status, 0)`,
  },
  {
    id: 'hard-memory-leak',
    prompt:
      'The process in src/server.ts grows without end and slows down under load. Find all causes and fix them without changing the exported functions or their results for valid use. handle(request) must stay correct when many requests run at once. Sessions end 1000 ms after their last use, measured with the clock given to setClock.',
    files: {
      'src/bus.ts': `type Fn = (value: string) => void\nconst listeners: Fn[] = []\nexport function subscribe(fn: Fn) {\n  listeners.push(fn)\n  return () => {\n    listeners.filter(other => other !== fn)\n  }\n}\nexport function publish(value: string) {\n  for (const fn of listeners) fn(value)\n}\nexport function listenerCount() {\n  return listeners.length\n}\n`,
      'src/server.ts': `import { publish, subscribe } from './bus'\n\ntype Request = { session: string; path: string; body?: string }\ntype Session = { hits: number; lastUsed: number; log: string[] }\n\nlet clock = () => Date.now()\nexport function setClock(next: () => number) {\n  clock = next\n}\n\nconst sessions: Record<string, Session> = {}\nconst cache = new Map<string, string>()\nlet current: Session\n\nexport async function handle(request: Request): Promise<string> {\n  current = sessions[request.session] ??= { hits: 0, lastUsed: clock(), log: [] }\n  current.hits++\n  const events: string[] = []\n  const stop = subscribe(value => events.push(value))\n  const key = JSON.stringify(request) + clock()\n  if (cache.has(key)) return cache.get(key)!\n  await new Promise(resolve => setTimeout(resolve, 1))\n  if (request.path === '/fail') throw new Error('failed')\n  publish(request.path)\n  current.log.push(request.path)\n  const result = request.path + ':' + current.hits\n  cache.set(key, result)\n  stop()\n  return result\n}\n\nexport function stats() {\n  return { sessions: Object.keys(sessions).length, cached: cache.size }\n}\n`,
    },
    check: `import { handle, setClock, stats } from './src/server'
import { listenerCount } from './src/bus'
let t = 0; setClock(() => t)
assert.equal(await handle({ session: 'a', path: '/x' }), '/x:1'); t = 1; assert.equal(await handle({ session: 'a', path: '/x' }), '/x:2'); assert.equal(listenerCount(), 0)
await assert.rejects(handle({ session: 'a', path: '/fail' }), /failed/); assert.equal(listenerCount(), 0)
const many = await Promise.all(Array.from({ length: 20 }, (_, i) => handle({ session: 's' + i, path: '/p' + i }))); assert.deepEqual(many, Array.from({ length: 20 }, (_, i) => '/p' + i + ':1'))
t = 900; await handle({ session: 's0', path: '/k' }); t = 1500; assert.equal(await handle({ session: 's0', path: '/k' }), '/k:3'); assert.ok(stats().sessions <= 1, 'old sessions stay')
t = 2600; assert.equal(await handle({ session: 's0', path: '/k' }), '/k:1')
for (let i = 0; i < 300; i++) { t += 5; await handle({ session: 'u' + i, path: '/' + i, body: 'x' }) }
assert.ok(stats().sessions <= 205, 'sessions ' + stats().sessions); assert.ok(stats().cached <= 1000 && stats().cached < 301, 'cache ' + stats().cached); assert.equal(listenerCount(), 0)
process.exit(0)`,
  },
  {
    id: 'hard-refactor-plugin-api',
    prompt:
      'The plugins in src/plugins use the old callback style. Change the plugin API in src/host.ts to promises: a plugin exports { name, transform(text): string | Promise<string> }. Move all plugins to it, and make run(text) in src/host.ts apply them in alphabetical order by name, each on the result of the one before. A plugin that throws or rejects is skipped, its name goes into the returned skipped list, and the text from before it is used. run returns { text, skipped }. Plugins must not be able to block each other for more than 50 ms: a slower one counts as failed. Nothing of the callback style may be left. Update docs/plugins.md so its example is correct.',
    files: {
      'src/host.ts': `import * as fs from 'node:fs'\nimport * as path from 'node:path'\n\nexport function run(text: string, done: (error: Error | null, text?: string) => void) {\n  const folder = path.join(__dirname, 'plugins')\n  const plugins = fs.readdirSync(folder).map(file => require(path.join(folder, file)))\n  let index = 0\n  const next = (error: Error | null, value?: string) => {\n    if (error) return done(error)\n    const plugin = plugins[index++]\n    if (!plugin) return done(null, value)\n    plugin.transform(value, next)\n  }\n  next(null, text)\n}\n`,
      'src/plugins/a.ts': `export const name = 'upper'\nexport function transform(text: string, callback: (error: Error | null, text?: string) => void) {\n  callback(null, text.toUpperCase())\n}\n`,
      'src/plugins/b.ts': `export const name = 'exclaim'\nexport function transform(text: string, callback: (error: Error | null, text?: string) => void) {\n  setTimeout(() => callback(null, text + '!'), 1)\n}\n`,
      'src/plugins/c.ts': `export const name = 'reject-digits'\nexport function transform(text: string, callback: (error: Error | null, text?: string) => void) {\n  if (/\\d/.test(text)) callback(new Error('digits'))\n  else callback(null, '[' + text + ']')\n}\n`,
      'src/plugins/d.ts': `export const name = 'slow-when-long'\nexport function transform(text: string, callback: (error: Error | null, text?: string) => void) {\n  setTimeout(() => callback(null, text + '~'), text.length > 12 ? 400 : 1)\n}\n`,
      'docs/plugins.md':
        '# Plugins\n\n```ts\nexport const name = "trim"\nexport function transform(text, callback) {\n  callback(null, text.trim())\n}\n```\n',
    },
    check: `import { readdirSync } from 'node:fs'
import { run } from './src/host'
const r = run as any
assert.deepEqual(await r('hi'), { text: '[HI!]~'.toUpperCase(), skipped: [] })
assert.deepEqual(await r('a1'), { text: 'A1!~', skipped: ['reject-digits'] })
const t = Date.now(); assert.deepEqual(await r('a long sentence'), { text: '[A LONG SENTENCE!]', skipped: ['slow-when-long'] }); assert.ok(Date.now() - t < 300)
for (const f of readdirSync('src/plugins')) assert.ok(!/callback/.test(readFileSync('src/plugins/' + f, 'utf8')), f)
assert.ok(!/callback|done\\(/.test(readFileSync('src/host.ts', 'utf8'))); assert.ok(!/callback/.test(readFileSync('docs/plugins.md', 'utf8')))
process.exit(0)`,
  },
  ...PROJECT_TASKS,
]
