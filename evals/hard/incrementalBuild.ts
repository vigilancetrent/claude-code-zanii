import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const incrementalBuild: EvalTask = {
  id: 'hard-incremental-build',
  runtime: 'node',
  prompt:
    'This build tool compiles only what has changed, but people do not trust it any more: sometimes an old result stays, sometimes it compiles far too much, and sometimes it never ends. docs/build.md says how it must work. Find every place in src that does not fit and correct it. createBuilder and the form of its results stay as they are. Compiling everything on every build is not a solution.',
  files: {
    ...MODULE_PACKAGE,
    'docs/build.md': `# Build

createBuilder({ files, compile, state }) returns { build(), output(path), save() }. files has list() and read(path), and its content can change between two builds. Paths have / between the parts, such as "lib/a.src". Files that do not end with .src are not compiled. build() returns { built, removed, failed }.

1. A line import "<path>" is an import. It begins the line, apart from spaces, and nothing but spaces follows. A line such as // import "./a" is not one. The path starts with ./ or ../ and belongs to the folder of the file. The ending .src can be left out. The same file imported twice, also in different spellings, is one import.
2. compile(path, text, imports) gives the output text of a file. imports is an array of { path, output } for its direct imports, in the order of the text.
3. A file is compiled again when at least one of these is different from its last successful compile: its text, the list of its imports, the output of a direct import, or the settings. If an import was compiled again but its output is the same as before, that alone is no reason.
4. The settings are the JSON in build.json, or {} without that file. They are compared as data: spaces and the order of keys make no difference. The order in arrays does.
5. built lists the compiled files in the order of compiling: a file comes after its imports. If several could be next, the first one in the order of < on texts is taken.
6. When a file is gone, its output is gone too, and removed lists it, sorted. A file that had no output just before is not listed there.
7. failed is a list of { path, reason }, sorted by path. The reasons are "Missing import: <path>" for the first import in the text that does not exist, "Import cycle: a.src > b.src > a.src" for all files that are part of a cycle, "Compile error: <message>" when compile throws, and "Import failed: <path>" for the first import in the text that is itself in failed. They are checked in the order missing, cycle, import failed, compile error.
8. The text of a cycle starts and ends with the file of the cycle that is first in the order of <, and follows the shortest way back to it. If there are several shortest ways, at each step the import that is first in the order of < is taken. Each file of the cycle gets the same text. The examples in the tests have only separate, simple cycles.
9. A failed file has no output, and it is tried again in every build until it works. If its text, imports, import outputs and settings are then the same as in its last successful compile, it still has to be compiled, because the output is gone. It does not count as removed.
10. save() returns a text. A builder that is created with this text as state goes on as if it was the same one, also in another process. If state cannot be read as such a text, the builder starts from nothing.
11. Contents that are different always count as different, also when only the order of letters has changed.
`,
    'src/paths.js': `export function resolveImport(from, target) {
  const folder = from.split('/').slice(0, -1).join('/')
  const path = target.replace('./', folder ? folder + '/' : '')
  return path.endsWith('.src') ? path : path + '.src'
}
`,
    'src/parse.js': `import { resolveImport } from './paths.js'

export function importsOf(path, text) {
  return [...text.matchAll(/import "([^"]+)"/g)].map(match => resolveImport(path, match[1]))
}
`,
    'src/hash.js': `export function hash(text) {
  let sum = 0
  for (const character of text) sum += character.charCodeAt(0)
  return sum.toString(36) + '-' + text.length
}
`,
    'src/settings.js': `export function readSettings(files) {
  return files.list().includes('build.json') ? files.read('build.json') : '{}'
}
`,
    'src/graph.js': `import { importsOf } from './parse.js'

export function readGraph(files) {
  const graph = new Map()
  for (const path of files.list().sort()) {
    if (!path.endsWith('.src')) continue
    const text = files.read(path)
    graph.set(path, { path, text, imports: importsOf(path, text) })
  }
  return graph
}
`,
    'src/order.js': `export function buildOrder(graph) {
  const order = []
  const visit = path => {
    if (order.includes(path)) return
    for (const next of graph.get(path)?.imports ?? []) visit(next)
    order.push(path)
  }
  for (const path of graph.keys()) visit(path)
  return order.filter(path => graph.has(path))
}
`,
    'src/failures.js': `export function findMissing(graph, path) {
  const missing = graph.get(path).imports.find(next => !graph.has(next))
  return missing ? 'Missing import: ' + missing : null
}
`,
    'src/keys.js': `import { hash } from './hash.js'

export function keyOf(graph, path) {
  const { text, imports } = graph.get(path)
  return hash(text + imports.map(next => graph.get(next)?.text ?? '').join(''))
}
`,
    'src/state.js': `export function loadState(text) {
  return text ? new Map(Object.entries(JSON.parse(text))) : new Map()
}

export function saveState(records) {
  return JSON.stringify(Object.fromEntries([...records].map(([path, { output }]) => [path, { output }])))
}
`,
    'src/run.js': `import { findMissing } from './failures.js'
import { readGraph } from './graph.js'
import { keyOf } from './keys.js'
import { buildOrder } from './order.js'
import { readSettings } from './settings.js'

export function runBuild({ files, compile, records }) {
  const graph = readGraph(files)
  const settings = readSettings(files)
  const built = []
  const failed = []
  for (const path of buildOrder(graph)) {
    const key = keyOf(graph, path)
    if (records.get(path)?.key === key) continue
    const missing = findMissing(graph, path)
    if (missing) {
      failed.push({ path, reason: missing })
      continue
    }
    const { text, imports } = graph.get(path)
    try {
      const output = compile(path, text, imports.map(next => ({ path: next, output: records.get(next)?.output })))
      records.set(path, { key, output, settings })
      built.push(path)
    } catch (error) {
      records.set(path, { key, output: '', settings })
      failed.push({ path, reason: 'Compile error: ' + error.message })
    }
  }
  const removed = [...records.keys()].filter(path => !graph.has(path))
  return { built, removed, failed }
}
`,
    'src/builder.js': `import { runBuild } from './run.js'
import { loadState, saveState } from './state.js'

export function createBuilder({ files, compile, state }) {
  const records = loadState(state)
  return {
    build: () => runBuild({ files, compile, records }),
    output: path => records.get(path)?.output,
    save: () => saveState(records),
  }
}
`,
    'src/index.js': `export { createBuilder } from './builder.js'
`,
    'test/build.test.js': String.raw`import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBuilder } from '../src/index.js'

test('compiles only a changed file', () => {
  const content = { 'a.src': 'import "./b"\nA', 'b.src': 'B', 'c.src': 'C' }
  const files = { list: () => Object.keys(content), read: path => content[path] }
  const builder = createBuilder({ files, compile: (path, text) => text.toLowerCase() })
  assert.deepEqual(builder.build(), { built: ['b.src', 'a.src', 'c.src'], removed: [], failed: [] })
  assert.deepEqual(builder.build(), { built: [], removed: [], failed: [] })
  content['c.src'] = 'CC'
  assert.deepEqual(builder.build(), { built: ['c.src'], removed: [], failed: [] })
  assert.equal(builder.output('c.src'), 'cc')
})
`,
  },
  check: String.raw`import { createBuilder } from './src/index.js'
function bench(content, state) {
  const calls = []; const box = { broken: new Set() }; const files = { list: () => Object.keys(content), read: path => { if (!Object.hasOwn(content, path)) throw new Error('no file ' + path); return content[path] } }
  const compile = (path, text, imports) => { calls.push(path); if (box.broken.has(path)) throw new Error('bad ' + path); return text.split('\n').filter(line => !/^ *import "/.test(line) && !line.startsWith('#')).join('|') + '(' + imports.map(item => item.path + '=' + item.output).join() + ')' }
  const start = saved => { box.builder = createBuilder({ files, compile, state: saved }) }; start(state)
  const step = (built, removed = [], failed = []) => { calls.length = 0; const result = box.builder.build(); assert.deepEqual(result, { built, removed, failed: failed.map(([path, reason]) => ({ path, reason })) }); assert.deepEqual(calls.filter(path => !box.broken.has(path)), built) }
  return { box, step, start, out: path => box.builder.output(path) }
}
{ const c = { 'a.src': 'import "./b"\nA', 'b.src': 'import "./lib/c.src"\nB', 'lib/c.src': 'import "../d"\nimport "./../d.src"\nimport "../lib/../d"\nC', 'd.src': 'D', 'e.src': '// import "./zz"\nx import "./zz"\nimport "./zz" x\nE', 'note.txt': 'import "./q"' }
  const { box, step, out, start } = bench(c); step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']); assert.equal(out('a.src'), 'A(b.src=B(lib/c.src=C(d.src=D())))'); step([])
  c['d.src'] = 'D2'; step(['d.src', 'lib/c.src', 'b.src', 'a.src']); assert.equal(out('a.src'), 'A(b.src=B(lib/c.src=C(d.src=D2())))'); c['d.src'] = '# note\nD2'; step(['d.src'], [], []); c['d.src'] = '# ntoe\nD2'; step(['d.src']); c['e.src'] = 'E1'; step(['e.src']); c['e.src'] = '1E'; step(['e.src'])
  c['build.json'] = '{"x":1,"y":{"a":[1,2],"b":2}}'; step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']); c['build.json'] = '{ "y": {"b":2, "a":[1, 2]}, "x":1 }'; step([]); c['build.json'] = '{"x":1,"y":{"a":[2,1],"b":2}}'; step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']); delete c['build.json']; step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']); c['build.json'] = '{}'; step([])
  const saved = box.builder.save(); assert.equal(typeof saved, 'string'); start(saved); step([]); assert.equal(out('e.src'), '1E()'); c['d.src'] = 'D3'; step(['d.src', 'lib/c.src', 'b.src', 'a.src']); c['build.json'] = '{"n":1}'; start(box.builder.save()); step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']); for (const junk of ['{', 'null', '[]', '5', '"x"', '', '{"a.src":null}', '{"a.src":1}']) { start(junk); step(['d.src', 'e.src', 'lib/c.src', 'b.src', 'a.src']) } }
{ const c = { 'a.src': 'import "./b"\nA', 'b.src': 'B', 'z.src': 'import "./a"' }; const { box, step, out, start } = bench(c); step(['b.src', 'a.src', 'z.src']); delete c['b.src']; step([], ['b.src'], [['a.src', 'Missing import: b.src'], ['z.src', 'Import failed: a.src']]); assert.equal(out('b.src'), undefined); assert.equal(out('a.src'), undefined); assert.equal(out('z.src'), undefined); start(box.builder.save()); step([], [], [['a.src', 'Missing import: b.src'], ['z.src', 'Import failed: a.src']]); c['b.src'] = 'B'; step(['b.src', 'a.src', 'z.src']); step([])
  box.broken.add('a.src'); step([]); c['a.src'] += '!'; step([], [], [['a.src', 'Compile error: bad a.src'], ['z.src', 'Import failed: a.src']]); assert.equal(out('a.src'), undefined); step([], [], [['a.src', 'Compile error: bad a.src'], ['z.src', 'Import failed: a.src']]); start(box.builder.save()); step([], [], [['a.src', 'Compile error: bad a.src'], ['z.src', 'Import failed: a.src']]); c['a.src'] = 'import "./b"\nA'; box.broken.clear(); step(['a.src', 'z.src']); assert.equal(out('z.src'), '(a.src=A(b.src=B()))'); box.broken.add('a.src'); c['a.src'] += '?'; step([], [], [['a.src', 'Compile error: bad a.src'], ['z.src', 'Import failed: a.src']]); delete c['a.src']; step([], [], [['z.src', 'Missing import: a.src']]); delete c['z.src']; step([]); delete c['b.src']; step([], ['b.src']); step([]) }
{ const c = { 'c.src': 'import "./b"', 'b.src': 'import "./a"\nimport "./free"', 'a.src': 'import "./c"', 'x.src': 'import "./free"\nimport "./b"\nimport "./a"', 'y.src': 'import "./gone"\nimport "./y"', 'self.src': 'import "./self"', 'free.src': 'F', 'w.src': 'import "./x"\nimport "./free"' }; const { step } = bench(c); const text = 'Import cycle: a.src > c.src > b.src > a.src'; const want = [['a.src', text], ['b.src', text], ['c.src', text], ['self.src', 'Import cycle: self.src > self.src'], ['w.src', 'Import failed: x.src'], ['x.src', 'Import failed: b.src'], ['y.src', 'Missing import: gone.src']]; step(['free.src'], [], want); step([], [], want); c['a.src'] = 'A'; step(['a.src', 'b.src', 'c.src', 'x.src', 'w.src'], [], [want[3], want[6]]) }
{ const c = { 'm.src': 'import "./z"\nimport "./k"', 'z.src': 'Z', 'k.src': 'K', 'b.src': 'B', 'n.src': 'N' }; const { step, out } = bench(c); step(['b.src', 'k.src', 'n.src', 'z.src', 'm.src']); c['m.src'] = 'import "./k"\nimport "./z"'; step(['m.src']); assert.equal(out('m.src'), '(k.src=K(),z.src=Z())'); assert.equal(out('none.src'), undefined); assert.equal(out('constructor'), undefined) }
{ const c = { 'p.src': 'P' }; for (let i = 0; i < 60; i++) c['l' + String(i).padStart(2, '0') + '.src'] = (i < 59 ? ['import "./l' + String(i + 1).padStart(2, '0') + '"', ...(i < 58 ? ['import "./l' + String(i + 2).padStart(2, '0') + '"'] : [])].join('\n') : 'end'); const files = { list: () => Object.keys(c), read: path => c[path] }; const builder = createBuilder({ files, compile: path => path }); assert.equal(builder.build().built.length, 61); assert.equal(builder.build().built.length, 0) }`,
}
