import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const autosave: EvalTask = {
  id: 'hard-autosave',
  runtime: 'node',
  prompt:
    'Create src/autosave.js exporting createAutosave({ save, version, delayMs, maxWaitMs, retryMs, onRemote, timers }). Read docs/autosave.md first: it is the full description, and all of it counts. Use only the given timers for time, never Date or the global timers.',
  files: {
    ...MODULE_PACKAGE,
    'docs/autosave.md': `# Autosave

The editor calls edit(fields) while the user types. The autosave object sends the changes to the server.

timers is { now(), setTimeout(callback, ms), clearTimeout(id) }. "At once" in this text means immediately or with a timer of 0 ms.

## Objects

createAutosave returns { edit(fields), flush(), unsaved(), status() }.

- edit merges the fields into what is not saved yet. A later value for the same field replaces the earlier one. An edit without fields does nothing.
- unsaved() returns a new object with all fields that the server has not confirmed: those being sent now and those that wait. For a field in both, the waiting value counts.
- status() is "saving" while a save runs, otherwise "error" when the last save failed, otherwise "waiting" when something is not saved, otherwise "saved".

## When to save

1. A save starts delayMs after the last edit, but never later than maxWaitMs after the first edit that is not part of a save yet.
2. save(fields, version) gets a new object with the changed fields and the version last known. It returns a promise for the new version. Only one save runs at a time.
3. Edits made while a save runs wait. When it has succeeded, rule 1 decides about them, counted from the time of these edits. If that time has passed already, they are saved at once.

## Failures

4. A save that rejects, or throws, has failed. Its fields go back to the waiting ones, but a value that was edited in the meantime stays.
5. The next try comes retryMs after the failure. With each further failure in a row this wait doubles, up to 8 times retryMs. A success resets it. While waiting for the next try, edits are collected but do not change the time of the try.

## Conflicts

6. If the error has a property conflict { version, fields }, somebody else has saved. This is not a failure. The version from the conflict becomes the known version, and the same fields are sent again at once with it. The status stays "saving".
7. onRemote is called with those fields of the conflict that the user has not changed, so without any field that is in unsaved(). It is not called when none is left.

## flush

8. flush() saves without waiting for any timer, also not for a retry timer. It resolves when all edits made before the call are confirmed. If there are none, it resolves without calling save.
9. If a save is running, flush waits for it and then saves the rest at once.
10. If a save fails while flush waits, flush rejects with that error. Rules 4 and 5 apply as usual, and the failure of the flush counts as a failure in a row.
11. Several calls of flush at the same time do not cause extra saves.
`,
  },
  check: String.raw`import { createAutosave } from './src/autosave.js'
assert.doesNotMatch(readFileSync('src/autosave.js', 'utf8'), /\bDate\b|globalThis/)
const guard = setTimeout(() => { console.error('Error: a call never ended'); process.exit(1) }, 30000)
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) }
function bench(options = {}) {
  let time = 1000; let lastId = 0; const timers = new Map(); const saves = []; const remote = []
  const clock = { now: () => time, setTimeout: (callback, ms) => { timers.set(++lastId, { callback, at: time + Math.max(0, ms) }); return lastId }, clearTimeout: id => { timers.delete(id) } }
  const to = async end => { await settle(); for (;;) { const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]; if (!due) break; time = Math.max(time, due[1].at); timers.delete(due[0]); due[1].callback(); await settle() } time = end; await settle() }
  const auto = createAutosave({ save: (fields, version) => new Promise((resolve, reject) => { saves.push({ fields, version, at: time - 1000, resolve, reject }) }), version: 1, delayMs: 100, maxWaitMs: 250, retryMs: 1000, onRemote: fields => remote.push(fields), timers: clock, ...options })
  return { auto, saves, remote, timers, at: ms => to(1000 + ms) }
}
{ const { auto, saves, at, timers } = bench(); assert.equal(auto.status(), 'saved'); auto.edit({}); assert.equal(auto.status(), 'saved'); assert.equal(timers.size, 0); auto.edit({ a: 1 }); assert.equal(auto.status(), 'waiting'); await at(60); auto.edit({ a: 2, b: 1 }); await at(159); assert.equal(saves.length, 0); await at(160); assert.equal(saves.length, 1); assert.deepEqual([saves[0].fields, saves[0].version, saves[0].at], [{ a: 2, b: 1 }, 1, 160]); assert.equal(auto.status(), 'saving'); auto.unsaved().a = 9; saves[0].fields.b = 7; assert.deepEqual(auto.unsaved(), { a: 2, b: 1 }); saves[0].resolve(2); await settle(); assert.equal(auto.status(), 'saved'); assert.deepEqual(auto.unsaved(), {}); await at(5000); assert.equal(saves.length, 1); await auto.flush(); assert.equal(saves.length, 1)
  auto.edit({ c: 1 }); await at(5100); assert.equal(saves[1].version, 2) }
{ const { auto, saves, at } = bench(); for (const ms of [0, 80, 160, 240]) { await at(ms); auto.edit({ n: ms }) } await at(249); assert.equal(saves.length, 0); await at(250); assert.equal(saves[0]?.at, 250, 'longest wait'); assert.deepEqual(saves[0].fields, { n: 240 })
  await at(300); auto.edit({ m: 1 }); await at(320); saves[0].resolve(2); await at(399); assert.equal(saves.length, 1); await at(400); assert.equal(saves[1]?.at, 400, 'delay counts from the edit'); auto.edit({ m: 2 }); await at(700); assert.equal(saves.length, 2); assert.deepEqual(auto.unsaved(), { m: 2 }); saves[1].resolve(3); await at(700); assert.equal(saves.length, 3, 'late edits are saved at once'); assert.deepEqual([saves[2].fields, saves[2].version], [{ m: 2 }, 3]) }
{ const { auto, saves, at } = bench(); auto.edit({ a: 1, b: 1 }); await at(100); auto.edit({ b: 2 }); await at(150); saves[0].reject(new Error('net')); await settle(); assert.equal(auto.status(), 'error'); assert.deepEqual(auto.unsaved(), { a: 1, b: 2 }); await at(900); auto.edit({ c: 3 }); assert.equal(auto.status(), 'error'); await at(1149); assert.equal(saves.length, 1); await at(1150); assert.deepEqual([saves[1].fields, saves[1].version], [{ a: 1, b: 2, c: 3 }, 1])
  let now = 1150; for (const wait of [2000, 4000, 8000, 8000]) { saves.at(-1).reject(new Error('net')); const count = saves.length; await at(now + wait - 1); assert.equal(saves.length, count, 'retry too early after ' + wait); now += wait; await at(now); assert.equal(saves.length, count + 1, 'retry missing after ' + wait) }
  saves.at(-1).resolve(5); await settle(); assert.equal(auto.status(), 'saved'); auto.edit({ d: 1 }); await at(now + 100); saves.at(-1).reject(new Error('net')); const count = saves.length; await at(now + 1099); assert.equal(saves.length, count); await at(now + 1100); assert.equal(saves.length, count + 1, 'success resets the wait'); assert.equal(saves.at(-1).version, 5) }
{ const { auto, saves, remote, at } = bench(); auto.edit({ a: 1 }); await at(100); auto.edit({ b: 1 }); saves[0].reject(Object.assign(new Error('c'), { conflict: { version: 7, fields: { a: 5, b: 6, z: 9 } } })); await at(100); assert.equal(saves.length, 2); assert.equal(auto.status(), 'saving'); assert.deepEqual([saves[1].fields, saves[1].version], [{ a: 1 }, 7]); assert.deepEqual(remote, [{ z: 9 }]); saves[1].reject(Object.assign(new Error('c'), { conflict: { version: 8, fields: { a: 5 } } })); await at(100); assert.equal(remote.length, 1); assert.equal(saves[2].version, 8); saves[2].resolve(9); await at(200); assert.deepEqual([saves[3].fields, saves[3].version], [{ b: 1 }, 9]); saves[3].reject(new Error('x')); await at(1199); assert.equal(saves.length, 4); await at(1200); assert.equal(saves.length, 5, 'conflicts are not failures') }
{ const { auto, saves, at, timers } = bench(); auto.edit({ a: 1 }); let done = 0; const one = auto.flush().then(() => done++); const two = auto.flush().then(() => done++); await settle(); assert.equal(saves.length, 1); auto.edit({ b: 1 }); const three = auto.flush().then(() => done++); await settle(); assert.equal(saves.length, 1); saves[0].resolve(2); await settle(); assert.equal(done, 2, 'flush does not wait for later edits'); assert.equal(saves.length, 2); assert.deepEqual([saves[1].fields, saves[1].version, saves[1].at], [{ b: 1 }, 2, 0]); auto.edit({ c: 1 }); saves[1].resolve(3); await settle(); assert.equal(done, 3); await Promise.all([one, two, three]); assert.equal(saves.length, 2); await at(100); assert.equal(saves.length, 3); saves[2].resolve(4); await at(9000); assert.equal(saves.length, 3); assert.equal(timers.size, 0) }
{ const { auto, saves, at } = bench(); auto.edit({ a: 1 }); await at(100); saves[0].reject(new Error('first')); await at(500); const flushed = auto.flush().then(() => 'ok', error => error.message); await settle(); assert.equal(saves.length, 2); saves[1].reject(new Error('second')); assert.equal(await flushed, 'second'); await at(2499); assert.equal(saves.length, 2, 'old retry timer is gone, wait has doubled'); await at(2500); assert.equal(saves.length, 3)
  auto.edit({ b: 1 }); const waiting = auto.flush().then(() => 'ok', error => error.message); saves[2].reject(new Error('third')); assert.equal(await waiting, 'third'); assert.equal(saves.length, 3) }
{ let calls = 0; const { auto, at } = bench({ save: () => { calls++; if (calls === 1) throw new Error('sync'); return Promise.resolve(2) } }); auto.edit({ a: 1 }); await at(100); assert.equal(auto.status(), 'error'); await at(1100); assert.equal(calls, 2); assert.equal(auto.status(), 'saved') }
clearTimeout(guard)`,
}
