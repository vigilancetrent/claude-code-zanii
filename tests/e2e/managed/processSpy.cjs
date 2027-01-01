const childProcess = require('node:child_process')
const dns = require('node:dns')
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const net = require('node:net')
const path = require('node:path')

const LOG_PATH = process.env.SPY_LOG
const ALLOWED_PORTS = new Set((process.env.SPY_ALLOWED_PORTS ?? '').split(','))
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
const WRITE_FUNCTIONS = [
  'appendFile',
  'chmod',
  'copyFile',
  'cp',
  'link',
  'mkdir',
  'mkdtemp',
  'rename',
  'rm',
  'rmdir',
  'symlink',
  'truncate',
  'unlink',
  'utimes',
  'writeFile',
]
const READ_FUNCTIONS = ['readFile', 'readdir']
const TWO_PATH_FUNCTIONS = new Set([
  'copyFile',
  'cp',
  'link',
  'rename',
  'symlink',
])
const START_FUNCTIONS = [
  'exec',
  'execFile',
  'execFileSync',
  'execSync',
  'fork',
  'spawn',
  'spawnSync',
]
const appendLine = fs.appendFileSync.bind(fs)

let isRecording = false

function record(kind, detail) {
  if (isRecording) return
  isRecording = true
  try {
    appendLine(LOG_PATH, `${JSON.stringify({ kind, ...detail })}\n`)
  } finally {
    isRecording = false
  }
}

function wrap(owner, name, before) {
  const original = owner[name]
  if (typeof original !== 'function') return
  owner[name] = Object.assign(function (...args) {
    before(args)
    return original.apply(this, args)
  }, original)
}

function recordPath(kind, name, value) {
  if (
    typeof value !== 'string' &&
    !Buffer.isBuffer(value) &&
    !(value instanceof URL)
  )
    return
  const text =
    value instanceof URL
      ? require('node:url').fileURLToPath(value)
      : String(value)
  record(kind, { name, path: path.resolve(text) })
}

function recordOpen(args) {
  const flags = args[1] ?? 'r'
  const isWrite =
    typeof flags === 'number'
      ? (flags &
          (fs.constants.O_WRONLY |
            fs.constants.O_RDWR |
            fs.constants.O_CREAT)) !==
        0
      : typeof flags === 'string' && flags !== 'r' && flags !== 'rs'
  recordPath(isWrite ? 'write' : 'read', 'open', args[0])
}

function watchFiles(owner, suffix) {
  for (const name of WRITE_FUNCTIONS) {
    wrap(owner, name + suffix, args => {
      recordPath('write', name, args[0])
      if (TWO_PATH_FUNCTIONS.has(name)) recordPath('write', name, args[1])
    })
  }
  for (const name of READ_FUNCTIONS) {
    wrap(owner, name + suffix, args => recordPath('read', name, args[0]))
  }
  wrap(owner, `open${suffix}`, recordOpen)
}

function addressOf(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof first === 'object' && first !== null) return first
  return typeof first === 'number' || /^\d+$/.test(first)
    ? { port: first, host: args[1] }
    : { path: first }
}

function watchNetwork() {
  const originalConnect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (...args) {
    const { host = 'localhost', port, path: pipePath } = addressOf(args)
    const isAllowed = LOCAL_HOSTS.has(host) && ALLOWED_PORTS.has(String(port))
    const address = pipePath ?? `${host}:${port}`
    record(isAllowed ? 'connection' : 'refused', { address })
    if (isAllowed) return originalConnect.apply(this, args)
    process.nextTick(() => this.destroy(new Error(`spy refused ${address}`)))
    return this
  }
  for (const owner of [dns, dns.promises]) {
    for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
      wrap(owner, name, args => {
        if (!LOCAL_HOSTS.has(args[0]))
          record('refused', { address: `dns ${args[0]}` })
      })
    }
  }
}

function watchStarts() {
  for (const name of START_FUNCTIONS) {
    wrap(childProcess, name, args => {
      const list = Array.isArray(args[1]) ? args[1] : []
      record('start', { command: [args[0], ...list].join(' ') })
    })
  }
}

if (LOG_PATH && !process.env.SPY_OWNER) {
  process.env.SPY_OWNER = String(process.pid)
  watchNetwork()
  watchStarts()
  watchFiles(fs, '')
  watchFiles(fs, 'Sync')
  watchFiles(fs.promises, '')
  syncBuiltinESMExports()
}
