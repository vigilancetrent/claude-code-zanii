import type { Reference } from './types'

export const configLanguageReference: Reference = {
  files: {
    'src/scanner.js': String.raw`export class Scanner {
  constructor(file, text) {
    this.file = file
    this.text = text
    this.index = 0
    this.line = 1
    this.column = 1
  }

  get next() {
    return this.text[this.index]
  }

  get place() {
    return { file: this.file, line: this.line, column: this.column }
  }

  get atLineEnd() {
    return this.next === undefined || this.next === '\n' || this.startsWith('\r\n')
  }

  startsWith(text) {
    return this.text.startsWith(text, this.index)
  }

  take(count = 1) {
    const taken = this.text.slice(this.index, this.index + count)
    for (const character of taken.split('')) {
      this.column = character === '\n' ? 1 : this.column + 1
      if (character === '\n') this.line++
    }
    this.index += count
    return taken
  }

  takeWhile(pattern) {
    let taken = ''
    while (this.next !== undefined && pattern.test(this.next)) taken += this.take()
    return taken
  }

  expect(text) {
    if (!this.startsWith(text)) fail(this.place)
    return this.take(text.length)
  }

  skipBlanks() {
    this.takeWhile(/[ \t]/)
    if (this.next === '#') while (!this.atLineEnd) this.take()
  }

  skipLines() {
    this.skipBlanks()
    while (this.next !== undefined && this.atLineEnd) {
      this.take(this.next === '\r' ? 2 : 1)
      this.skipBlanks()
    }
  }
}

export function fail({ file, line, column }, text = 'Unexpected character') {
  throw new Error(file + ':' + line + ':' + column + ': ' + text)
}
`,
    'src/values.js': String.raw`import { fail } from './scanner.js'

const NAME_START = /[A-Za-z_]/
const NAME_PART = /[A-Za-z0-9_-]/
const ESCAPES = { '"': '"', '\\': '\\', n: '\n', t: '\t', $: '$' }
const WORDS = { true: true, false: false, null: null }

export function readName(scanner) {
  if (!NAME_START.test(scanner.next ?? '')) fail(scanner.place)
  return scanner.takeWhile(NAME_PART)
}

function readDigits(scanner) {
  let digits = ''
  for (;;) {
    if (!/\d/.test(scanner.next ?? '')) fail(scanner.place)
    digits += scanner.takeWhile(/\d/)
    if (scanner.next !== '_') return digits
    scanner.take()
  }
}

function readNumber(scanner) {
  let text = scanner.next === '-' ? scanner.take() : ''
  text += readDigits(scanner)
  if (scanner.next === '.') text += scanner.take() + readDigits(scanner)
  return { kind: 'plain', value: Number(text) }
}

function readReference(scanner, refs) {
  const place = scanner.place
  scanner.take(2)
  const path = []
  do {
    let part = ''
    while (scanner.next !== undefined && !/[.)\s"]/.test(scanner.next)) part += scanner.take()
    if (!part) fail(scanner.place)
    path.push(part)
  } while (scanner.next === '.' && scanner.take())
  scanner.expect(')')
  const ref = { path, place }
  refs.push(ref)
  return ref
}

function addText(parts, text) {
  if (typeof parts.at(-1) === 'string') parts[parts.length - 1] += text
  else parts.push(text)
}

export function readQuoted(scanner, refs) {
  const start = scanner.place
  const parts = []
  scanner.expect('"')
  while (scanner.next !== '"') {
    if (scanner.atLineEnd) fail(start, 'Text is not closed')
    if (scanner.next === '\\') {
      const place = scanner.place
      scanner.take()
      if (!Object.hasOwn(ESCAPES, scanner.next ?? '')) fail(place, 'Unknown escape')
      addText(parts, ESCAPES[scanner.take()])
    } else if (refs && scanner.startsWith('$(')) parts.push(readReference(scanner, refs))
    else addText(parts, scanner.take())
  }
  scanner.take()
  return { kind: 'text', parts }
}

function findEnd(scanner, word, start) {
  const lines = scanner.text.slice(scanner.index).split('\n')
  const count = lines.findIndex(line => line.trim() === word)
  if (count < 0) fail(start, 'Text is not closed')
  return { count, indent: /^[ \t]*/.exec(lines[count])[0] }
}

function skipIndent(scanner, indent) {
  for (const character of indent) {
    if (scanner.next !== character) return
    scanner.take()
  }
}

function readBlockText(scanner, refs) {
  const start = scanner.place
  scanner.take(2)
  const word = scanner.takeWhile(/[A-Z]/)
  if (!word) fail(scanner.place)
  scanner.skipBlanks()
  if (!scanner.atLineEnd) fail(scanner.place)
  if (scanner.next === undefined) fail(start, 'Text is not closed')
  scanner.take(scanner.next === '\r' ? 2 : 1)
  const { count, indent } = findEnd(scanner, word, start)
  const parts = []
  for (let line = 0; line < count; line++) {
    if (line > 0) addText(parts, '\n')
    skipIndent(scanner, indent)
    while (!scanner.atLineEnd) {
      if (scanner.startsWith('$(')) parts.push(readReference(scanner, refs))
      else addText(parts, scanner.take())
    }
    scanner.take(scanner.next === '\r' ? 2 : 1)
  }
  scanner.takeWhile(/[ \t]/)
  scanner.take(word.length)
  return { kind: 'text', parts }
}

function readList(scanner, refs) {
  const items = []
  scanner.take()
  scanner.skipLines()
  while (scanner.next !== ']') {
    items.push(readValue(scanner, refs))
    scanner.skipLines()
    if (scanner.next === ']') break
    scanner.expect(',')
    scanner.skipLines()
  }
  scanner.take()
  return { kind: 'list', items }
}

export function readValue(scanner, refs) {
  if (scanner.next === '"') return readQuoted(scanner, refs)
  if (scanner.next === '[') return readList(scanner, refs)
  if (scanner.startsWith('<<')) return readBlockText(scanner, refs)
  const word = Object.keys(WORDS).find(text => scanner.startsWith(text))
  if (!word) return readNumber(scanner)
  scanner.take(word.length)
  return { kind: 'plain', value: WORDS[word] }
}
`,
    'src/statements.js': String.raw`import path from 'node:path'
import { fail, Scanner } from './scanner.js'
import { readName, readQuoted, readValue } from './values.js'

export const newBlock = () => ({ kind: 'block', entries: new Map() })

function openBlock(parent, name, place, where) {
  const present = parent.entries.get(name)
  if (present && present.kind !== 'block') fail(place, 'Already defined: ' + [...where, name].join('.'))
  if (!present) parent.entries.set(name, newBlock())
  return parent.entries.get(name)
}

function readLabel(scanner) {
  scanner.take()
  let label = ''
  while (scanner.next !== '"' || label === '') {
    if (/["\r\n]/.test(scanner.next ?? '\n') || scanner.next === '.') fail(scanner.place)
    if (label.endsWith('$') && scanner.next === '(') fail(scanner.place)
    label += scanner.take()
  }
  scanner.take()
  return label
}

export function readFiles(file, readFile) {
  const root = newBlock()
  const refs = []
  const open = []

  function readStatement(scanner, block, where) {
    const place = scanner.place
    const name = readName(scanner)
    if (name === 'include' && block === root) return readInclude(scanner)
    scanner.takeWhile(/[ \t]/)
    if (scanner.next === '=') {
      if (block.entries.has(name)) fail(place, 'Already defined: ' + [...where, name].join('.'))
      scanner.take()
      scanner.takeWhile(/[ \t]/)
      const found = []
      const value = readValue(scanner, found)
      for (const ref of found) refs.push(Object.assign(ref, { owner: value }))
      block.entries.set(name, value)
      return
    }
    if (scanner.next !== '{' && scanner.next !== '"') fail(scanner.place)
    let inner = openBlock(block, name, place, where)
    let innerWhere = [...where, name]
    if (scanner.next === '"') {
      const labelPlace = scanner.place
      const label = readLabel(scanner)
      inner = openBlock(inner, label, labelPlace, innerWhere)
      innerWhere = [...innerWhere, label]
      scanner.takeWhile(/[ \t]/)
    }
    scanner.expect('{')
    readStatements(scanner, inner, innerWhere)
    scanner.expect('}')
  }

  function readInclude(scanner) {
    scanner.takeWhile(/[ \t]/)
    const place = scanner.place
    const { parts } = readQuoted(scanner)
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(scanner.file), parts.join('')))
    if (open.includes(target)) fail(place, 'Include cycle: ' + target)
    readWhole(target, () => fail(place, 'Cannot read: ' + target))
  }

  function readStatements(scanner, block, where) {
    scanner.skipLines()
    while (scanner.next !== undefined && scanner.next !== '}') {
      readStatement(scanner, block, where)
      scanner.skipBlanks()
      if (!scanner.atLineEnd && !(scanner.next === '}' && block !== root)) fail(scanner.place)
      scanner.skipLines()
    }
  }

  function readWhole(name, whenMissing) {
    let text
    try {
      text = readFile(name)
    } catch (error) {
      whenMissing(error)
    }
    const scanner = new Scanner(name, text)
    open.push(name)
    readStatements(scanner, root, [])
    if (scanner.next !== undefined) fail(scanner.place)
    open.pop()
  }

  readWhole(file, error => {
    throw error
  })
  return { root, refs }
}
`,
    'src/references.js': `import { fail } from './scanner.js'

function find(root, path) {
  return path.reduce((node, name) => (node?.kind === 'block' ? node.entries.get(name) : undefined), root)
}

function valuesIn(node) {
  return node.kind === 'block' ? [...node.entries.values()].flatMap(valuesIn) : [node]
}

function leadsBack(ref, refsOf) {
  const waiting = [ref.target]
  const seen = new Set(waiting)
  while (waiting.length) {
    for (const value of valuesIn(waiting.pop())) {
      if (value === ref.owner) return true
      for (const { target } of refsOf.get(value) ?? []) {
        if (!target || seen.has(target)) continue
        seen.add(target)
        waiting.push(target)
      }
    }
  }
  return false
}

const isSingle = node => node.kind === 'text' && node.parts.length === 1 && typeof node.parts[0] !== 'string'

function finalKind(node) {
  let current = node
  while (current && isSingle(current)) current = current.parts[0].target
  return current?.kind
}

function textsIn(node) {
  return node.kind === 'list' ? node.items.flatMap(textsIn) : [node]
}

function checkReferences(root, refs) {
  const refsOf = new Map()
  const mixed = new Set()
  for (const ref of refs) {
    ref.target = find(root, ref.path)
    refsOf.set(ref.owner, [...(refsOf.get(ref.owner) ?? []), ref])
    for (const text of textsIn(ref.owner)) if (text.kind === 'text' && !isSingle(text)) for (const part of text.parts) mixed.add(part)
  }
  const cyclic = new Set(refs.filter(ref => ref.target && leadsBack(ref, refsOf)))
  for (const ref of refs) {
    const path = ref.path.join('.')
    if (!ref.target) fail(ref.place, 'Unknown reference: ' + path)
    if (cyclic.has(ref)) fail(ref.place, 'Reference cycle: ' + path)
    if (cyclic.size === 0 && mixed.has(ref) && ['list', 'block'].includes(finalKind(ref.target))) {
      fail(ref.place, 'Not a text: ' + path)
    }
  }
}

function build(node, done) {
  if (node.kind === 'plain') return node.value
  if (node.kind === 'list') return node.items.map(item => build(item, done))
  if (node.kind === 'block') {
    const object = {}
    for (const [name, value] of node.entries) {
      Object.defineProperty(object, name, { value: build(value, done), enumerable: true, writable: true, configurable: true })
    }
    return object
  }
  if (isSingle(node)) return build(node.parts[0].target, done)
  if (!done.has(node)) {
    const texts = node.parts.map(part => (typeof part === 'string' ? part : String(build(part.target, done))))
    done.set(node, texts.join(''))
  }
  return done.get(node)
}

export function finish(root, refs) {
  checkReferences(root, refs)
  return build(root, new Map())
}
`,
    'src/config.js': `import { finish } from './references.js'
import { readFiles } from './statements.js'

export function loadConfig(file, readFile) {
  const { root, refs } = readFiles(file, readFile)
  return finish(root, refs)
}
`,
  },
  wrong: [
    {
      name: 'reports a cycle at a reference that only leads into it',
      edits: [
        {
          file: 'src/references.js',
          find: 'if (!target || seen.has(target)) continue',
          put: 'if (seen.has(target)) return true\n        if (!target) continue',
        },
      ],
    },
    {
      name: 'puts settings into objects by plain assignment',
      edits: [
        {
          file: 'src/references.js',
          find: 'Object.defineProperty(object, name, { value: build(value, done), enumerable: true, writable: true, configurable: true })',
          put: 'object[name] = build(value, done)',
        },
      ],
    },
  ],
}
