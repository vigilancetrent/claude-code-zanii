import type { Reference } from './types'

export const incrementalBuildReference: Reference = {
  files: {
    'src/paths.js': `import path from 'node:path'

export function resolveImport(from, target) {
  const resolved = path.posix.join(path.posix.dirname(from), target)
  return resolved.endsWith('.src') ? resolved : resolved + '.src'
}
`,
    'src/parse.js': String.raw`import { resolveImport } from './paths.js'

export function importsOf(path, text) {
  const targets = [...text.matchAll(/^[ \t]*import "(\.\.?\/[^"\n]+)"[ \t]*\r?$/gm)].map(match => match[1])
  return [...new Set(targets.map(target => resolveImport(path, target)))]
}
`,
    'src/hash.js': `import { createHash } from 'node:crypto'

export function hash(text) {
  return createHash('sha256').update(text).digest('hex')
}
`,
    'src/settings.js': `function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (typeof value !== 'object' || value === null) return value
  return Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, item]) => ({ key, item: sortKeys(item) }))
}

export function readSettings(files) {
  const text = files.list().includes('build.json') ? files.read('build.json') : '{}'
  return JSON.stringify([sortKeys(JSON.parse(text))])
}
`,
    'src/order.js': `export function buildOrder(graph, failed) {
  const order = []
  const placed = new Set()
  const waiting = new Set([...graph.keys()].sort())
  const isReady = path => graph.get(path).imports.every(next => placed.has(next) || failed.has(next) || !graph.has(next))
  while (waiting.size) {
    const next = [...waiting].find(isReady)
    waiting.delete(next)
    placed.add(next)
    order.push(next)
  }
  return order
}
`,
    'src/failures.js': `export function findMissing(graph, path) {
  const missing = graph.get(path).imports.find(next => !graph.has(next))
  return missing ? 'Missing import: ' + missing : null
}

function wayBack(graph, start) {
  const queue = [[start]]
  const seen = new Set()
  while (queue.length) {
    const way = queue.shift()
    for (const next of [...(graph.get(way.at(-1))?.imports ?? [])].sort()) {
      if (next === start) return [...way, start]
      if (seen.has(next)) continue
      seen.add(next)
      queue.push([...way, next])
    }
  }
  return null
}

function reachableFrom(graph, start) {
  const seen = new Set()
  const waiting = [start]
  while (waiting.length) {
    for (const next of graph.get(waiting.pop())?.imports ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      waiting.push(next)
    }
  }
  return seen
}

export function findCycles(graph) {
  const reachable = new Map([...graph.keys()].map(path => [path, reachableFrom(graph, path)]))
  const reasons = new Map()
  for (const [path, targets] of reachable) {
    if (!targets.has(path)) continue
    const [first] = [...targets].filter(other => reachable.get(other)?.has(path)).sort()
    reasons.set(path, 'Import cycle: ' + wayBack(graph, first).join(' > '))
  }
  return reasons
}
`,
    'src/keys.js': `import { hash } from './hash.js'

export function keyOf(text, imports, settings) {
  return hash(JSON.stringify([text, imports, settings]))
}
`,
    'src/state.js': `const isRecord = record => typeof record?.key === 'string' && typeof record.output === 'string'

export function loadState(text) {
  try {
    const { records } = JSON.parse(text)
    return records.every(([, record]) => isRecord(record)) ? new Map(records) : new Map()
  } catch {
    return new Map()
  }
}

export function saveState(records) {
  return JSON.stringify({ records: [...records] })
}
`,
    'src/run.js': `import { findCycles, findMissing } from './failures.js'
import { readGraph } from './graph.js'
import { keyOf } from './keys.js'
import { buildOrder } from './order.js'
import { readSettings } from './settings.js'

function dropRemoved(records, graph) {
  const removed = [...records.keys()].filter(path => !graph.has(path)).sort()
  for (const path of removed) records.delete(path)
  return removed
}

function findImportFailed(graph, path, reasons) {
  const failed = graph.get(path).imports.find(next => reasons.has(next))
  return failed ? 'Import failed: ' + failed : null
}

export function runBuild({ files, compile, records }) {
  const graph = readGraph(files)
  const settings = readSettings(files)
  const removed = dropRemoved(records, graph)
  const reasons = findCycles(graph)
  for (const path of graph.keys()) {
    const missing = findMissing(graph, path)
    if (missing) reasons.set(path, missing)
  }
  const built = []

  function buildFile(path) {
    const reason = reasons.get(path) ?? findImportFailed(graph, path, reasons)
    if (reason) return reason
    const { text, imports } = graph.get(path)
    const inputs = imports.map(next => ({ path: next, output: records.get(next).output }))
    const key = keyOf(text, inputs, settings)
    if (records.get(path)?.key === key) return null
    try {
      records.set(path, { key, output: compile(path, text, inputs) })
      built.push(path)
      return null
    } catch (error) {
      return 'Compile error: ' + error.message
    }
  }

  for (const path of buildOrder(graph, reasons)) {
    const reason = buildFile(path)
    if (!reason) continue
    reasons.set(path, reason)
    records.delete(path)
  }
  const failed = [...reasons].map(([path, reason]) => ({ path, reason })).sort((a, b) => (a.path < b.path ? -1 : 1))
  return { built, removed, failed }
}
`,
  },
  wrong: [
    {
      name: 'ignores the settings',
      edits: [
        {
          file: 'src/run.js',
          find: 'keyOf(text, inputs, settings)',
          put: "keyOf(text, inputs, '')",
        },
      ],
    },
    {
      name: 'compiles a file again whenever an import was compiled again',
      edits: [
        {
          file: 'src/run.js',
          find: 'if (records.get(path)?.key === key) return null',
          put: 'if (records.get(path)?.key === key && !imports.some(next => built.includes(next))) return null',
        },
      ],
    },
  ],
}
