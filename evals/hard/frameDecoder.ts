import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const frameDecoder: EvalTask = {
  id: 'hard-frame-decoder',
  runtime: 'node',
  prompt:
    'Create src/decoder.js exporting class FrameDecoder with constructor({ maxPayload, maxMessage }), push(bytes) and end(). It reads the byte stream of a noisy serial line. push takes a Uint8Array of any length, also 0, and returns an array of events, end returns the last events. The format is in docs/frames.md. The list of all events must be exactly the same however the stream is cut into pieces. The bytes given to push may be reused by the caller afterwards.',
  files: {
    ...MODULE_PACKAGE,
    'docs/frames.md': `# Frames

| Bytes | Meaning |
|---|---|
| 1 | start, always A5 (hex) |
| 1 | flags: bit 0 is set in the last frame of a message, bit 1 in a message that is text. All other bits are 0 |
| 1 | stream, 0 to 255 |
| 2 | length of the payload, high byte first |
| length | payload, may be empty and may contain any byte, also A5 |
| 1 | check: the sum of all bytes from flags to the end of the payload, modulo 256 |

## Finding frames

1. A frame begins at a byte A5 if its flags are allowed, its length is at most maxPayload, and its check is right.
2. If one of these is wrong, only the byte A5 is skipped, and the search goes on with the byte after it. So a frame can also begin inside the bytes that first looked like the payload of another one.
3. A frame that is not complete yet waits for more bytes. As soon as the bytes that are there show that rule 1 cannot hold, it is given up.
4. Skipped bytes are reported as { type: "skipped", bytes: n }, together for all skipped bytes between two good frames. The event comes just before the events of the next good frame, and it also comes when that frame has no event of its own. At end() it comes for the rest.
5. At end() no more bytes will come. An incomplete frame is then given up by rule 2, and the search goes on in its bytes.

## Messages

6. A message is one or more frames of the same stream, up to the frame with bit 0. Frames of different streams can be mixed. The result is { type: "text", stream, text } or { type: "data", stream, data }, with data as a Uint8Array.
7. If a later frame of a message has another bit 1 than the first, the event { type: "error", stream, reason: "mixed" } is given.
8. If the payloads of a message together are longer than maxMessage, { type: "error", stream, reason: "too long" } is given with the frame that goes over it. "mixed" is looked at first.
9. After such an error the rest of this message is ignored, up to and including its last frame. Then the stream works as normal again. If the frame with the error is itself the last, nothing more is ignored.
10. A text message is decoded when it is complete. If it is not valid UTF-8, { type: "error", stream, reason: "utf8" } is given instead. A character may be split over frames. A byte order mark at the start stays in the text as U+FEFF.
11. At end(), after the events of all good frames and the skipped bytes, each message that has begun and is not complete gives { type: "error", stream, reason: "incomplete" }, in ascending order of stream. Messages that are being ignored after an error do not give one.
12. After end(), push and end throw Error("Decoder has ended").
`,
  },
  check: String.raw`import { FrameDecoder } from './src/decoder.js'
const options = { maxPayload: 300, maxMessage: 1000 }; const bytes = text => [...new TextEncoder().encode(text)]
const frame = (flags, stream, payload, check = 0) => { const body = [flags, stream, payload.length >> 8, payload.length & 255, ...payload]; return [0xa5, ...body, (body.reduce((sum, byte) => sum + byte, 0) + check) & 255] }
const plain = events => events.map(event => (event.data ? { ...event, data: [...event.data] } : event))
let seed = 3; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
function run(stream, cut, settings = options) { const decoder = new FrameDecoder(settings); const events = []; const shared = new Uint8Array(4096); for (let i = 0; i < stream.length; ) { const size = Math.max(0, Math.min(cut(), stream.length - i, 4096)); shared.set(stream.slice(i, i + size)); events.push(...decoder.push(shared.subarray(0, size))); shared.fill(0xa5); i += size } events.push(...decoder.end()); assert.throws(() => decoder.push(new Uint8Array(1)), /^Error: Decoder has ended$/); assert.throws(() => decoder.end(), /Decoder has ended/); return plain(events) }
const cuts = () => [() => 4096, () => 1, () => random(4), () => 7, () => random(60)]
const gives = (stream, want, settings) => { for (const cut of cuts()) assert.deepEqual(run(stream, cut, settings), want) }
const text = (stream, value) => ({ type: 'text', stream, text: value }); const data = (stream, value) => ({ type: 'data', stream, data: value }); const skipped = count => ({ type: 'skipped', bytes: count }); const error = (stream, reason) => ({ type: 'error', stream, reason })
gives([], []); gives(frame(3, 1, bytes('hi')), [text(1, 'hi')]); gives(frame(1, 255, []), [data(255, [])]); gives(frame(3, 0, []), [text(0, '')]); gives(frame(1, 9, [0xa5, 0, 0xa5]), [data(9, [0xa5, 0, 0xa5])]); gives([1, 2, ...frame(3, 1, bytes('a')), 3, 0xa5], [skipped(2), text(1, 'a'), skipped(2)])
gives([...frame(2, 1, bytes('zü').slice(0, 2)), ...frame(0, 2, [1]), ...frame(3, 1, bytes('zü').slice(2)), ...frame(1, 2, [2])], [text(1, 'zü'), data(2, [1, 2])]); gives(frame(3, 1, [0xef, 0xbb, 0xbf, 65]), [text(1, '\ufeffA')]); gives([...frame(3, 1, [0xc3]), ...frame(3, 1, [0xed, 0xa0, 0x80]), ...frame(3, 1, [65])], [error(1, 'utf8'), error(1, 'utf8'), text(1, 'A')])
const inner = frame(3, 4, bytes('in')); gives(frame(1, 1, [9, ...inner, 9], 1), [skipped(6), text(4, 'in'), skipped(2)]); gives([0xa5, 1, 1, 0, 200, ...inner, 5], [skipped(5), text(4, 'in'), skipped(1)]); gives([0xa5, 0xa5, ...inner], [skipped(2), text(4, 'in')]); gives([0xa5, 1, 1, 0xff, ...inner], [skipped(4), text(4, 'in')]); gives([0xa5, 4, ...inner, 0xa5, 128, ...inner], [skipped(2), text(4, 'in'), skipped(2), text(4, 'in')]); gives([0xa5, 1, 1, 1, 0x2d, ...inner], [skipped(5), text(4, 'in')], options); gives(frame(1, 1, Array(300).fill(7)), [data(1, Array(300).fill(7))])
gives([1, ...frame(0, 1, [1]), 2, 3, ...frame(1, 1, [2]), 4], [skipped(1), skipped(2), data(1, [1, 2]), skipped(1)]); gives([0xa5, 1, 7, 0, 40, ...frame(0, 3, [1]), ...frame(2, 2, [65]), 0xa5, 1], [skipped(5), skipped(2), error(2, 'incomplete'), error(3, 'incomplete')])
gives([...frame(0, 1, [1]), ...frame(2, 1, [2]), ...frame(0, 1, [3]), ...frame(3, 1, [4]), ...frame(1, 1, [5])], [error(1, 'mixed'), data(1, [5])]); gives([...frame(2, 1, [65]), ...frame(1, 1, [66]), ...frame(3, 1, [67])], [error(1, 'mixed'), text(1, 'C')]); gives([...frame(0, 1, [1]), ...frame(2, 1, [2])], [error(1, 'mixed')])
const big = Array(4).fill(1); const small = { maxPayload: 4, maxMessage: 10 }; gives([...frame(0, 1, big), ...frame(0, 1, big), ...frame(0, 1, [1, 1]), ...frame(1, 1, []), ...frame(0, 1, big), ...frame(0, 1, big), ...frame(0, 1, big), ...frame(2, 1, big), ...frame(0, 2, [1]), ...frame(1, 1, big), ...frame(1, 1, [6]), ...frame(1, 2, [2])], [data(1, Array(10).fill(1)), error(1, 'too long'), data(1, [6]), data(2, [1, 2])], small); gives([...frame(0, 1, big), ...frame(0, 1, big), ...frame(3, 1, big), ...frame(1, 1, [1])], [error(1, 'mixed'), data(1, [1])], small); gives([...frame(0, 1, big), ...frame(0, 1, big), ...frame(1, 1, big), ...frame(1, 1, [1])], [error(1, 'too long'), data(1, [1])], small); gives(frame(1, 1, [1, 1, 1, 1, 1]), [skipped(11)], small); gives(frame(1, 1, [1, 2, 3]), [error(1, 'too long')], { maxPayload: 4, maxMessage: 2 })
const decoder = new FrameDecoder(options); assert.deepEqual(decoder.push(new Uint8Array(frame(3, 1, bytes('now')))), [text(1, 'now')], 'events come at once'); assert.deepEqual(decoder.push(new Uint8Array([0xa5, 1, 1, 0xff])), []); assert.deepEqual(decoder.push(new Uint8Array(frame(3, 1, bytes('x')))), [skipped(4), text(1, 'x')])
for (let round = 0; round < 60; round++) { const stream = []; for (let i = 0; i < 30; i++) { const kind = random(6); if (kind === 0) stream.push(...Array.from({ length: random(9) }, () => [0xa5, 0, 1, 2, 3, random(256)][random(6)])); else stream.push(...frame(random(4), random(3), Array.from({ length: random(12) }, () => [0xa5, 1, 0, 65, random(256)][random(5)]), kind === 1 ? 1 : 0)) } const results = cuts().map(cut => run(stream, cut, { maxPayload: 40, maxMessage: 30 })); for (const result of results) assert.deepEqual(result, results[0]); assert.ok(results[0].some(event => event.type !== 'skipped')) }`,
}
