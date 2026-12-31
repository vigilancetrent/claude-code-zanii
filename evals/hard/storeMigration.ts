import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const storeMigration: EvalTask = {
  id: 'hard-store-migration',
  runtime: 'node',
  prompt:
    'Create src/migrate.js exporting migrate(disk). It brings the data files of a shop to version 4, as described in docs/migration.md. The data is old and messy, and an earlier migration stopped half way, so both old forms of a row can stand in the same file. The power can fail at any call of disk. The next run of migrate must then finish the work, with exactly the same files in the end as a run without a power failure. src/diskExample.js shows what a disk is.',
  files: {
    ...MODULE_PACKAGE,
    'src/diskExample.js': `export function createDisk(files = {}) {
  const content = new Map(Object.entries(files))
  return {
    list: () => [...content.keys()].sort(),
    read(name) {
      if (!content.has(name)) throw new Error('No such file: ' + name)
      return content.get(name)
    },
    write(name, text) {
      content.set(name, text)
    },
    rename(from, to) {
      content.set(to, this.read(from))
      content.delete(from)
    },
    remove(name) {
      content.delete(name)
    },
  }
}
`,
    'docs/migration.md': String.raw`# Migration to version 4

A disk has list(), read(name), write(name, text), rename(from, to) and remove(name), all synchronous. rename replaces an existing file and is atomic: it happens completely or not at all. write is not: when the power fails, any part of the text can be in the file. Any call can throw when the power fails, and then nothing else of this run happens.

## Files

customers.jsonl and orders.jsonl have one JSON object per line. Lines with nothing but spaces are ignored. A missing file counts as empty. version.json is {"version":4} after the migration. If it says 4 already, migrate does nothing: it writes, renames and removes nothing. In every other case, also when the file is missing, the migration runs. version.json must say 4 only when everything else is finished, and that includes removing files that only the migration needed.

## Backup

Before anything is changed, customers.jsonl, orders.jsonl and version.json are copied without any change to backup/customers.jsonl, backup/orders.jsonl and backup/version.json, as far as they exist. After a power failure the backup must still be the original data and never something half migrated or half written.

## Customers

Old rows are { id: 12, name: "Last, First", phone: "...", created: "31/12/2024", email? } or { id: 12, first, last, phones: [...], created: "2024-12-31", email? }. A row with a field name is of the first form. New rows have exactly these fields in this order:

    {"id":"c-000012","first":"Ann","last":"Lee","email":"ann@x.test","phones":["+4930123"],"created":"2024-12-31"}

1. id is a whole number above 0, or already a text like "c-000012". The new id has c- and at least six digits.
2. name is split at the first comma. Without a comma it is all last name, and first is "". Spaces at both ends of first and last are removed.
3. email is put in lower case without spaces at both ends. A missing, null or empty email becomes null.
4. In phones everything but digits and a leading + is removed, and a leading 00 becomes +. Empty ones and repeated ones are left out, the order stays. A missing or null phone gives [].
5. created must be a real day of the calendar in the form of the row: 30/02/2024 is not one.

Customers with the same email (after rule 3, not null) are one person. The one with the smallest id number stays, with its own first, last and created. Its phones are followed by the phones of the others in ascending order of id, without repetition. All orders of the others go to it.

## Orders

Old rows are { id: "o1", customer: 12, total: "1.234,50", date: "31/12/2024", paid: true } or { id: "o1", customer: "c-000012", cents: 123450, status: "paid", date: "2024-12-31" }. A row with a field total is of the first form. customer can be a number or a text in both forms. New rows:

    {"id":"o1","customer":"c-000012","cents":123450,"status":"paid","date":"2024-12-31"}

6. total is a text with a comma for cents and dots for thousands ("5", "5,5", "5,50", "1.234,50", "1234,50", "-3,00"), or a JSON number like 12.5, which has at most two decimals. The result is exact.
7. paid true is the status "paid", false or missing is "open". The status of the second form is "paid", "open" or "refunded".

## Rows that cannot be used

8. Such rows go to rejected.jsonl, customers first, then orders, in the order of the lines, as {"file":"orders.jsonl","line":3,"reason":"...","text":"<the line as it was, without the line break>"}. Lines count from 1 with the ignored ones. The file is only there if there is a rejected row.
9. The reasons are, in this order of checking: "not json" (not a JSON object), "bad id" (for orders: not a text or empty), "duplicate id" (an earlier line that was not rejected has the same id, for customers after rule 1), "unknown customer" (orders only: customer is not the id of a customer that was kept or merged), "bad amount" (orders only, also when cents is not a whole number), "bad status" (orders only), "bad date".

## Result

customers.jsonl is sorted by the number in the id, orders.jsonl keeps its order. Every line ends with \n. A file without rows is empty, but customers.jsonl and orders.jsonl are always there. No other files are left behind than those named here and files that were there before.
`,
  },
  check: String.raw`import { migrate } from './src/migrate.js'
class PowerCut extends Error {}
function makeDisk(files, cutAt = Infinity, share = 0) {
  const content = new Map(Object.entries(files)); const state = { calls: 0, changes: 0, off: false }; const step = () => { if (state.off) throw new Error('work after the power cut'); if (++state.calls === cutAt) { state.off = true; return true } return false }
  const need = name => { if (!content.has(name)) throw new Error('No such file: ' + name); return content.get(name) }
  return { state, files: () => Object.fromEntries([...content].sort()), list() { if (step()) throw new PowerCut(); return [...content.keys()].sort() }, read(name) { if (step()) throw new PowerCut(); return need(name) }, write(name, text) { assert.equal(typeof text, 'string'); const cut = step(); state.changes++; if (cut && share === 0) throw new PowerCut(); content.set(name, cut ? text.slice(0, Math.floor(text.length * share)) : text); if (cut) throw new PowerCut() }, rename(from, to) { const cut = step(); state.changes++; if (cut && share === 0) throw new PowerCut(); content.set(to, need(from)); content.delete(from); if (cut) throw new PowerCut() }, remove(name) { const cut = step(); state.changes++; if (cut && share === 0) throw new PowerCut(); content.delete(name); if (cut) throw new PowerCut() } }
}
const row = value => JSON.stringify(value) + '\n'; const run = files => { const disk = makeDisk(files); migrate(disk); return disk.files() }
const customers = row({ id: 12, name: 'Lee ,  Ann Marie, Dr', phone: '0049 (30) 1-23', created: '31/12/2024', email: ' ANN@x.test ' }) + '\n' + row({ id: 3, first: ' Bo ', last: 'Kim', phones: ['+1 5', '00 1 5', '', '7+7'], created: '2024-02-29', email: '' }) + 'nonsense\r\n' + row({ id: 7, name: 'Prince', phone: null, created: '01/02/2023', email: 'ann@X.test' }) + row({ id: 'c-000012', first: 'x', last: 'y', phones: [], created: '2024-01-01' }) + row({ id: 1234567, first: 'Zed', last: '', created: '2024-01-01', email: 'Ann@x.test', phones: ['+493 0123', '99'] }) + row({ id: 0, name: 'a', created: '01/01/2024' }) + row([1]) + row({ id: 20, name: 'a', created: '30/02/2024' }) + row({ id: 20, name: 'Ok, Now', phone: '', created: '29/02/2024' }) + '   \n' + row({ id: 21, name: 'a, b', created: '2024-01-01' }) + row({ id: 2.5, name: 'a, b', created: '01/01/2024' }) + row({ id: 'c-1000000', first: 'M', last: 'N', phones: ['1'], created: '2024-05-05', email: null })
const orders = row({ id: 'o1', customer: 12, total: '1.234,50', date: '31/12/2024', paid: true }) + row({ id: 'o2', customer: 'c-1234567', cents: 5, status: 'refunded', date: '2024-12-31' }) + row({ id: 'o3', customer: 3, total: 19.99, date: '01/01/2024' }) + row({ id: 'o4', customer: 21, total: '5', date: '01/01/2024' }) + row({ id: 'o1', customer: 3, total: '5', date: '01/01/2024' }) + row({ id: 'o4', customer: 'c-000003', total: '-3,5', date: '01/01/2024', paid: false }) + row({ id: 5, customer: 3, total: '5', date: '01/01/2024' }) + ['1,234.50', '', '5,', '1.23,00', '5,555', 1.005, null, '1e3', ' 5'].map((total, i) => row({ id: 'b' + i, customer: 3, total, date: '01/01/2024' })).join('') + row({ id: 'c1', customer: 3, cents: 1.5, status: 'paid', date: '2024-01-01' }) + row({ id: 'c2', customer: 3, cents: 1, status: 'lost', date: '2024-13-01' }) + row({ id: 'c3', customer: 3, cents: 1, status: 'open', date: '2024-13-01' }) + row({ id: 'c4', customer: 7, total: '1234567.891.234,05', date: '01/01/2024' }) + row({ id: 'c5', customer: 7, total: '12.345.678,05', date: '1/1/2024' }) + row({ id: 'c6', customer: 7, total: 4.35, date: '10/10/2024' }).trimEnd()
const start = { 'customers.jsonl': customers, 'orders.jsonl': orders, 'other.txt': 'keep', 'version.json': '{"version":3}' }
const result = run(start); const parse = text => text.split('\n').slice(0, -1).map(line => JSON.parse(line))
assert.equal(result['customers.jsonl'], row({ id: 'c-000003', first: 'Bo', last: 'Kim', email: null, phones: ['+15', '77'], created: '2024-02-29' }) + row({ id: 'c-000007', first: '', last: 'Prince', email: 'ann@x.test', phones: ['+4930123', '99'], created: '2023-02-01' }) + row({ id: 'c-000020', first: 'Now', last: 'Ok', email: null, phones: [], created: '2024-02-29' }) + row({ id: 'c-1000000', first: 'M', last: 'N', email: null, phones: ['1'], created: '2024-05-05' }))
assert.equal(result['orders.jsonl'], [['o1', 'c-000007', 123450, 'paid', '2024-12-31'], ['o2', 'c-000007', 5, 'refunded', '2024-12-31'], ['o3', 'c-000003', 1999, 'open', '2024-01-01'], ['o4', 'c-000003', -350, 'open', '2024-01-01'], ['c6', 'c-000007', 435, 'open', '2024-10-10']].map(([id, customer, cents, status, date]) => row({ id, customer, cents, status, date })).join(''))
const rejected = parse(result['rejected.jsonl']); assert.deepEqual(rejected.map(({ file, line, reason }) => [file[0], line, reason].join(' ')), ['c 4 not json', 'c 6 duplicate id', 'c 8 bad id', 'c 9 not json', 'c 10 bad date', 'c 13 bad date', 'c 14 bad id', 'o 4 unknown customer', 'o 5 duplicate id', 'o 7 bad id', ...[8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(line => 'o ' + line + ' bad amount'), 'o 18 bad status', 'o 19 bad date', 'o 20 bad amount', 'o 21 bad date']); assert.deepEqual(Object.keys(rejected[0]), ['file', 'line', 'reason', 'text']); assert.equal(rejected[7].text, orders.split('\n')[3])
assert.deepEqual(Object.keys(result), ['backup/customers.jsonl', 'backup/orders.jsonl', 'backup/version.json', 'customers.jsonl', 'orders.jsonl', 'other.txt', 'rejected.jsonl', 'version.json']); assert.equal(result['backup/customers.jsonl'], customers); assert.equal(result['backup/orders.jsonl'], orders); assert.equal(result['backup/version.json'], '{"version":3}'); assert.deepEqual(JSON.parse(result['version.json']), { version: 4 }); assert.equal(result['other.txt'], 'keep')
const again = makeDisk(result); migrate(again); assert.equal(again.state.changes, 0, 'a second run changes nothing'); assert.deepEqual(again.files(), result)
assert.deepEqual(Object.keys(run({})), ['customers.jsonl', 'orders.jsonl', 'version.json']); const few = run({ 'customers.jsonl': row({ id: 1, name: 'A', created: '01/01/2024' }) }); assert.deepEqual(Object.keys(few), ['backup/customers.jsonl', 'customers.jsonl', 'orders.jsonl', 'version.json']); assert.equal(few['orders.jsonl'], '')
for (const files of [start, { 'orders.jsonl': orders }, {}]) { const want = run(files); const probe = makeDisk(files); migrate(probe); for (let cut = 1; cut <= probe.state.calls; cut++) for (const share of [0, 0.5, 1]) { const first = makeDisk(files, cut, share); assert.throws(() => migrate(first), PowerCut); assert.equal(first.state.calls, cut, 'work after the power cut'); const between = first.files(); const versionText = between['version.json']; if (versionText && versionText.includes('4')) assert.deepEqual(between, want, 'version 4 before the end'); assert.ok(versionText === files['version.json'] || JSON.parse(versionText).version === 4, 'version.json is half written'); for (const later of [1, 3, 6, 9]) { const second = makeDisk(between, later, share); try { migrate(second) } catch (error) { assert.ok(error instanceof PowerCut, 'error: after cut ' + cut + ': ' + error.message) } const third = makeDisk(second.files()); migrate(third); assert.deepEqual(third.files(), want, 'after cut ' + cut + ' and ' + later) } } }`,
}
