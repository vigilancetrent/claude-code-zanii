import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const chatChannel: EvalTask = {
  id: 'hard-chat-channel',
  runtime: 'node',
  prompt:
    'Add a new channel "chat" to this notification center. Chat must work in every place in which email, sms and push work today: sending, preferences, limits, fallbacks, quiet hours, digests, export and import, reports and texts. Nobody has a list of these places, so go through all of src. The facts for chat: a chat address is # or @ followed by 2 to 30 characters from a-z, 0-9, _ and -. A chat message has at most 200 characters, a longer one is cut to 199 and gets the character … at the end. It has no subject: the subject is put in front as "*<subject>* " before cutting, unless it is empty. At most 5 chat messages an hour go to one person. A chat message costs 0 cents. Chat is quiet in quiet hours like push. Chat goes into a digest like email. In the fallback order chat comes after push and before sms. In the compact export its letter is c, and in the saved bits of a preference it is the next free bit. New users have chat turned off. Its name is "Chat" in English and "Unterhaltung" in German. Everything that exists must stay as it is for the other channels, and data that was exported or saved before the change must still load. Update docs/channels.md.',
  files: {
    ...MODULE_PACKAGE,
    'docs/channels.md': `# Channels

| Channel | Address | Longest text | Per hour | Cost | Quiet hours | Digest |
|---|---|---|---|---|---|---|
| email | mail address | no limit | 20 | 0 | sent | yes |
| sms | phone number | 160 | 3 | 7 | sent | no |
| push | device token | 120 | 10 | 0 | waits | no |
`,
    'src/channels/email.js': String.raw`export const email = {
  isAddress: text => /^[^@\s]+@[^@\s]+$/.test(text),
  render: ({ subject, text }) => ({ subject, body: text }),
}
`,
    'src/channels/sms.js': String.raw`import { shorten } from '../shorten.js'

const MAX_LENGTH = 160

export const sms = {
  isAddress: text => /^\+\d{6,15}$/.test(text),
  render: ({ text }) => ({ body: shorten(text, MAX_LENGTH) }),
}
`,
    'src/channels/push.js': `import { shorten } from '../shorten.js'

const MAX_LENGTH = 120

export const push = {
  isAddress: text => /^[A-Za-z0-9]{8,}$/.test(text),
  render: ({ subject, text }) => ({ title: subject, body: shorten(text, MAX_LENGTH) }),
}
`,
    'src/channels/index.js': `import { email } from './email.js'
import { push } from './push.js'
import { sms } from './sms.js'

const channels = { email, sms, push }

export function channelFor(name) {
  if (!Object.hasOwn(channels, name)) throw new Error('Unknown channel: ' + name)
  return channels[name]
}
`,
    'src/shorten.js': `export function shorten(text, length) {
  return text.length <= length ? text : text.slice(0, length - 3) + '...'
}
`,
    'src/limits.js': `const HOUR_MS = 3_600_000
const PER_HOUR = { email: 20, sms: 3, push: 10 }

export function isOverLimit(history, user, channel, now) {
  const recent = history.filter(item => item.user === user && item.channel === channel && now - item.time < HOUR_MS)
  return recent.length >= PER_HOUR[channel]
}
`,
    'src/quiet.js': `const LOUD = ['email', 'sms']

export function mustWait(channel, user, now) {
  if (!user.quiet || LOUD.includes(channel)) return false
  const hour = new Date(now).getUTCHours()
  const { from, to } = user.quiet
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to
}

export function quietEnd(user, now) {
  const end = new Date(now)
  end.setUTCHours(user.quiet.to, 0, 0, 0)
  if (end.getTime() <= now) end.setUTCDate(end.getUTCDate() + 1)
  return end.getTime()
}
`,
    'src/fallback.js': `const ORDER = ['push', 'sms', 'email']

export function channelsToTry(wanted, isUsable) {
  const start = ORDER.indexOf(wanted)
  const rest = start < 0 ? [] : ORDER.slice(start + 1)
  return [wanted, ...rest].filter(isUsable)
}
`,
    'src/preferences.js': `const BITS = { email: 1, sms: 2, push: 4 }
const MARKETING = 8

export function defaultPreferences() {
  return { email: true, sms: false, push: true, marketing: false }
}

export function toBits(preferences) {
  let bits = preferences.marketing ? MARKETING : 0
  for (const [channel, bit] of Object.entries(BITS)) if (preferences[channel]) bits |= bit
  return bits
}

export function fromBits(bits) {
  return { email: Boolean(bits & 1), sms: Boolean(bits & 2), push: Boolean(bits & 4), marketing: Boolean(bits & MARKETING) }
}
`,
    'src/users.js': `import { channelFor } from './channels/index.js'
import { defaultPreferences } from './preferences.js'

export function createUser({ id, language = 'en', addresses = {}, preferences = {}, quiet = null }) {
  for (const [channel, address] of Object.entries(addresses)) {
    if (!channelFor(channel).isAddress(address)) throw new Error('Bad ' + channel + ' address: ' + address)
  }
  return { id, language, addresses: { ...addresses }, preferences: { ...defaultPreferences(), ...preferences }, quiet }
}
`,
    'src/digest.js': String.raw`import { channelName } from './texts.js'

export function canDigest(channel) {
  return channel === 'email'
}

export function digestOf(messages, language, channel) {
  return {
    subject: channelName(channel, language) + ' (' + messages.length + ')',
    text: messages.map(({ subject, text }) => '- ' + (subject ? subject + ': ' : '') + text).join('\n'),
  }
}
`,
    'src/texts.js': `const NAMES = {
  en: { email: 'Email', sms: 'Text message', push: 'Push message' },
  de: { email: 'E-Mail', sms: 'SMS', push: 'Mitteilung' },
}

export function channelName(channel, language) {
  return (NAMES[language] ?? NAMES.en)[channel]
}
`,
    'src/costs.js': `export function costOf(channel, parts = 1) {
  switch (channel) {
    case 'sms':
      return 7 * parts
    case 'email':
    case 'push':
      return 0
    default:
      throw new Error('No price: ' + channel)
  }
}
`,
    'src/center.js': `import { channelFor } from './channels/index.js'
import { costOf } from './costs.js'
import { canDigest, digestOf } from './digest.js'
import { channelsToTry } from './fallback.js'
import { isOverLimit } from './limits.js'
import { mustWait, quietEnd } from './quiet.js'
import { createUser } from './users.js'

export class Center {
  constructor(deliver) {
    this.deliver = deliver
    this.users = new Map()
    this.history = []
    this.waiting = []
  }

  addUser(details) {
    const user = createUser(details)
    this.users.set(user.id, user)
    return user
  }

  send(userId, channel, message, now) {
    const user = this.users.get(userId)
    if (!user) throw new Error('Unknown user: ' + userId)
    channelFor(channel)
    if (message.digest && canDigest(channel) && user.preferences[channel] && user.addresses[channel]) {
      this.waiting.push({ kind: 'digest', user: userId, channel, message, time: now })
      return 'digest'
    }
    const isUsable = name => Boolean(user.addresses[name] && user.preferences[name]) && !isOverLimit(this.history, userId, name, now)
    const [first] = channelsToTry(channel, isUsable)
    if (!first) return 'dropped'
    if (mustWait(first, user, now)) {
      this.waiting.push({ kind: 'quiet', user: userId, channel: first, message, time: quietEnd(user, now) })
      return 'waiting'
    }
    this.sendNow(user, first, message, now)
    return first
  }

  sendNow(user, channel, message, now) {
    this.deliver({ to: user.addresses[channel], channel, ...channelFor(channel).render(message) })
    this.history.push({ user: user.id, channel, time: now, cents: costOf(channel) })
  }

  releaseQuiet(now) {
    const due = this.waiting.filter(item => item.kind === 'quiet' && item.time <= now)
    this.waiting = this.waiting.filter(item => !due.includes(item))
    for (const item of due) this.sendNow(this.users.get(item.user), item.channel, item.message, now)
  }

  sendDigests(now) {
    const groups = Map.groupBy(
      this.waiting.filter(item => item.kind === 'digest'),
      item => item.user + ' ' + item.channel,
    )
    this.waiting = this.waiting.filter(item => item.kind !== 'digest')
    for (const items of groups.values()) {
      const user = this.users.get(items[0].user)
      const messages = items.map(item => item.message)
      this.sendNow(user, items[0].channel, digestOf(messages, user.language, items[0].channel), now)
    }
  }
}
`,
    'src/transfer.js': `import { fromBits, toBits } from './preferences.js'
import { createUser } from './users.js'

const LETTERS = { email: 'e', sms: 's', push: 'p' }

export function exportUser(user) {
  const addresses = Object.entries(LETTERS)
    .filter(([channel]) => user.addresses[channel])
    .map(([channel, letter]) => letter + '=' + encodeURIComponent(user.addresses[channel]))
  const quiet = user.quiet ? user.quiet.from + '-' + user.quiet.to : ''
  return [user.id, user.language, toBits(user.preferences), quiet, ...addresses].join('|')
}

export function importUser(line) {
  const [id, language, bits, quiet, ...parts] = line.split('|')
  const addresses = {}
  for (const part of parts) {
    const channel = Object.keys(LETTERS).find(name => part.startsWith(LETTERS[name] + '='))
    if (channel) addresses[channel] = decodeURIComponent(part.slice(2))
  }
  const [from, to] = quiet.split('-').map(Number)
  return createUser({ id, language, addresses, preferences: fromBits(Number(bits)), quiet: quiet ? { from, to } : null })
}
`,
    'src/report.js': `import { channelName } from './texts.js'

export function report(history, language = 'en') {
  const totals = { email: { count: 0, cents: 0 }, sms: { count: 0, cents: 0 }, push: { count: 0, cents: 0 } }
  for (const { channel, cents } of history) {
    if (!totals[channel]) continue
    totals[channel].count++
    totals[channel].cents += cents
  }
  return Object.entries(totals).map(([channel, { count, cents }]) => channelName(channel, language) + ': ' + count + ', ' + cents + ' cents')
}
`,
    'src/index.js': `export { Center } from './center.js'
export { defaultPreferences, fromBits, toBits } from './preferences.js'
export { report } from './report.js'
export { exportUser, importUser } from './transfer.js'
`,
    'test/center.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Center, report } from '../src/index.js'

test('falls back to sms', () => {
  const sent = []
  const center = new Center(message => sent.push(message))
  center.addUser({ id: 'u', addresses: { sms: '+4930123456' }, preferences: { sms: true } })
  assert.equal(center.send('u', 'push', { subject: 'Hi', text: 'there' }, 0), 'sms')
  assert.deepEqual(sent, [{ to: '+4930123456', channel: 'sms', body: 'there' }])
  assert.deepEqual(report(center.history), ['Email: 0, 0 cents', 'Text message: 1, 7 cents', 'Push message: 0, 0 cents'])
})
`,
  },
  check: String.raw`import { Center, defaultPreferences, exportUser, fromBits, importUser, report, toBits } from './src/index.js'
const HOUR = 3600000; const all = { email: 'a@b', sms: '+4930123456', push: 'abcdef1234', chat: '@ann_1' }; const on = { email: true, sms: true, push: true, chat: true }
const setup = details => { const sent = []; const center = new Center(message => sent.push(message)); const user = center.addUser({ id: 'u', addresses: all, preferences: on, ...details }); return { sent, center, user } }
const hi = { subject: 'Hi', text: 'there' }
{ const { center, sent } = setup(); assert.equal(center.send('u', 'chat', hi, 0), 'chat'); assert.deepEqual(sent, [{ to: '@ann_1', channel: 'chat', body: '*Hi* there' }]); center.send('u', 'chat', { subject: '', text: 'x'.repeat(200) }, 0); assert.equal(sent[1].body, 'x'.repeat(200)); center.send('u', 'chat', { text: 'x'.repeat(201) }, 0); assert.equal(sent[2].body, 'x'.repeat(199) + '…'); center.send('u', 'chat', { subject: 'S', text: 'y'.repeat(200) }, 0); assert.equal(sent[3].body, '*S* ' + 'y'.repeat(195) + '…'); assert.equal(sent[3].body.length, 200)
  assert.equal(center.send('u', 'chat', hi, 0), 'chat'); assert.equal(center.send('u', 'chat', hi, 1), 'sms', 'limit and fallback'); assert.equal(center.send('u', 'chat', hi, HOUR), 'chat')
  assert.deepEqual(report(center.history).filter(line => !line.startsWith('Chat')), ['Email: 0, 0 cents', 'Text message: 1, 7 cents', 'Push message: 0, 0 cents']); assert.deepEqual(report(center.history).filter(line => line.startsWith('Chat')), ['Chat: 6, 0 cents']); assert.ok(report(center.history, 'de').includes('Unterhaltung: 6, 0 cents')); assert.equal(report([]).length, 4) }
{ const { center } = setup({ addresses: { email: all.email, sms: all.sms, chat: all.chat } }); assert.equal(center.send('u', 'push', hi, 0), 'chat'); assert.equal(center.send('u', 'sms', hi, 0), 'sms') } { const { center } = setup({ preferences: { ...on, chat: false } }); assert.equal(center.send('u', 'chat', hi, 0), 'sms') } { const { center } = setup({ addresses: { push: all.push, email: all.email } }); assert.equal(center.send('u', 'chat', hi, 0), 'email') } { const { center } = setup({ addresses: { chat: all.chat } }); assert.equal(center.send('u', 'sms', hi, 0), 'dropped'); assert.equal(center.send('u', 'email', hi, 0), 'dropped') }
{ const { center, sent } = setup({ quiet: { from: 22, to: 7 } }); assert.equal(center.send('u', 'chat', hi, 23 * HOUR), 'waiting'); assert.equal(center.send('u', 'sms', hi, 23 * HOUR), 'sms'); center.releaseQuiet(30 * HOUR); assert.equal(sent.length, 1); center.releaseQuiet(31 * HOUR); assert.deepEqual(sent[1], { to: '@ann_1', channel: 'chat', body: '*Hi* there' }); assert.equal(center.send('u', 'chat', hi, 12 * HOUR), 'chat') }
{ const { center, sent } = setup({ language: 'de' }); for (const channel of ['chat', 'email', 'chat']) assert.equal(center.send('u', channel, { ...hi, digest: true }, 0), 'digest'); assert.notEqual(center.send('u', 'push', { ...hi, digest: true }, 0), 'digest'); sent.length = 0; center.sendDigests(5); assert.deepEqual(sent, [{ to: '@ann_1', channel: 'chat', body: '*Unterhaltung (2)* - Hi: there\n- Hi: there' }, { to: 'a@b', channel: 'email', subject: 'E-Mail (1)', body: '- Hi: there' }]) }
assert.deepEqual(defaultPreferences(), { email: true, sms: false, push: true, marketing: false, chat: false }); assert.equal(toBits({ ...on, marketing: false }), 23); assert.equal(toBits({ chat: true }), 16); for (let bits = 0; bits < 32; bits++) { assert.equal(toBits(fromBits(bits)), bits); assert.deepEqual(fromBits(bits), { email: Boolean(bits & 1), sms: Boolean(bits & 2), push: Boolean(bits & 4), marketing: Boolean(bits & 8), chat: Boolean(bits & 16) }) }
{ const { user } = setup({ language: 'de', quiet: { from: 22, to: 7 } }); const line = exportUser(user); assert.ok(line.startsWith('u|de|23|22-7|')); assert.deepEqual(line.split('|').slice(4).sort(), ['c=%40ann_1', 'e=a%40b', 'p=abcdef1234', 's=%2B4930123456']); assert.deepEqual(importUser(line), user); assert.deepEqual(importUser('old|en|13||e=a%40b|p=abcdef1234'), { id: 'old', language: 'en', addresses: { email: 'a@b', push: 'abcdef1234' }, preferences: { email: true, sms: false, push: true, marketing: true, chat: false }, quiet: null }) }
for (const address of ['#dev-team', '@ab', '#' + 'a'.repeat(30)]) setup({ addresses: { chat: address } }); for (const address of ['dev', '#a', '#' + 'a'.repeat(31), '@Ann', '@a b', '##ab', '@ab\n', 'x@ab', '']) assert.throws(() => setup({ addresses: { chat: address } }), error => error.message === 'Bad chat address: ' + address)
{ const { center, sent } = setup(); assert.throws(() => center.send('u', 'fax', hi, 0), /Unknown channel: fax/); center.send('u', 'sms', { text: 'z'.repeat(161) }, 0); assert.equal(sent[0].body, 'z'.repeat(157) + '...'); center.send('u', 'push', { subject: 'T', text: 'z'.repeat(121) }, 0); assert.deepEqual(sent[1], { to: all.push, channel: 'push', title: 'T', body: 'z'.repeat(117) + '...' }) }
assert.match(readFileSync('docs/channels.md', 'utf8'), /^\| *chat *\|.*200.*5.*\|/m, 'the docs miss chat')`,
}
