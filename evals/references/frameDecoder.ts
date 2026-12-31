import type { Reference } from './types'

export const frameDecoderReference: Reference = {
  files: {
    'src/messages.js': `const LAST = 1
const TEXT = 2

export class MessageBuilder {
  constructor(maxMessage) {
    this.maxMessage = maxMessage
    this.streams = new Map()
  }

  add({ flags, stream, payload }) {
    const isText = Boolean(flags & TEXT)
    const isLast = Boolean(flags & LAST)
    const message = this.streams.get(stream) ?? { isText, parts: [], length: 0, ignored: false }
    this.streams.set(stream, message)
    if (isLast) this.streams.delete(stream)
    if (message.ignored) return []
    message.parts.push(payload)
    message.length += payload.length
    const reason = message.isText !== isText ? 'mixed' : message.length > this.maxMessage ? 'too long' : null
    if (reason) {
      message.ignored = true
      message.parts = []
      return [{ type: 'error', stream, reason }]
    }
    return isLast ? [this.finish(stream, message)] : []
  }

  finish(stream, { isText, parts }) {
    const data = Uint8Array.from(Buffer.concat(parts))
    if (!isText) return { type: 'data', stream, data }
    try {
      return { type: 'text', stream, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data) }
    } catch {
      return { type: 'error', stream, reason: 'utf8' }
    }
  }

  incomplete() {
    return [...this.streams]
      .filter(([, message]) => !message.ignored)
      .sort(([a], [b]) => a - b)
      .map(([stream]) => ({ type: 'error', stream, reason: 'incomplete' }))
  }
}
`,
    'src/decoder.js': `import { MessageBuilder } from './messages.js'

const START = 0xa5
const ALLOWED_FLAGS = 3
const HEADER_LENGTH = 5
const WAITING = { state: 'waiting' }
const BAD = { state: 'bad' }

export class FrameDecoder {
  constructor({ maxPayload, maxMessage }) {
    this.maxPayload = maxPayload
    this.messages = new MessageBuilder(maxMessage)
    this.buffer = Buffer.alloc(0)
    this.skipped = 0
    this.ended = false
  }

  push(bytes) {
    this.requireOpen()
    this.buffer = Buffer.concat([this.buffer, bytes])
    return this.read(false)
  }

  end() {
    this.requireOpen()
    const events = this.read(true)
    this.ended = true
    return [...events, ...this.takeSkipped(), ...this.messages.incomplete()]
  }

  requireOpen() {
    if (this.ended) throw new Error('Decoder has ended')
  }

  takeSkipped() {
    const bytes = this.skipped
    this.skipped = 0
    return bytes ? [{ type: 'skipped', bytes }] : []
  }

  read(isEnd) {
    const events = []
    let at = 0
    while (at < this.buffer.length) {
      const found = this.frameAt(at)
      if (found.state === 'waiting' && !isEnd) break
      if (found.state === 'good') {
        events.push(...this.takeSkipped(), ...this.messages.add(found))
        at = found.end
      } else {
        this.skipped++
        at++
      }
    }
    this.buffer = this.buffer.subarray(at)
    return events
  }

  frameAt(at) {
    const { buffer } = this
    const available = buffer.length - at
    if (buffer[at] !== START) return BAD
    if (available > 1 && buffer[at + 1] > ALLOWED_FLAGS) return BAD
    if (available > 3 && buffer[at + 3] << 8 > this.maxPayload) return BAD
    if (available < HEADER_LENGTH) return WAITING
    const length = buffer.readUInt16BE(at + 3)
    if (length > this.maxPayload) return BAD
    const checkAt = at + HEADER_LENGTH + length
    if (checkAt >= buffer.length) return WAITING
    const sum = buffer.subarray(at + 1, checkAt).reduce((total, byte) => total + byte, 0)
    if (sum % 256 !== buffer[checkAt]) return BAD
    const payload = Uint8Array.from(buffer.subarray(at + HEADER_LENGTH, checkAt))
    return { state: 'good', flags: buffer[at + 1], stream: buffer[at + 2], payload, end: checkAt + 1 }
  }
}
`,
  },
  wrong: [
    {
      name: 'throws away the whole bad frame and not only its first byte',
      edits: [
        {
          file: 'src/decoder.js',
          find: 'if (sum % 256 !== buffer[checkAt]) return BAD',
          put: "if (sum % 256 !== buffer[checkAt]) return { state: 'bad', end: checkAt + 1 }",
        },
        {
          file: 'src/decoder.js',
          find: '        this.skipped++\n        at++',
          put: '        const next = found.end ?? at + 1\n        this.skipped += next - at\n        at = next',
        },
      ],
    },
    {
      name: 'drops an incomplete frame at the end without looking inside',
      edits: [
        {
          file: 'src/decoder.js',
          find: 'const events = this.read(true)',
          put: 'const events = this.read(false)\n    this.skipped += this.buffer.length',
        },
      ],
    },
  ],
}
