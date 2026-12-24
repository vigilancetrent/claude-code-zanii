import { afterEach, expect, test } from 'bun:test'
import {
  type CliSession,
  lastUserText,
  messageText,
  type ReplyHandler,
  start,
} from './harness.ts'

const SCENARIO_TIMEOUT_MS = 240_000
const STREAM_SETTLE_MS = 1500
const SLOW_REPLY_TEXT =
  'slow streaming reply that takes several seconds to arrive in full'
let session: CliSession | null = null

afterEach(async () => {
  await session?.stop()
  session = null
})

async function readySession(reply?: ReplyHandler): Promise<CliSession> {
  session = await start({ reply })
  await session.waitForReady()
  return session
}

function slowWhenAsked(trigger: string): ReplyHandler {
  return ({ body, index }) =>
    lastUserText(body).includes(trigger)
      ? { text: SLOW_REPLY_TEXT, chunks: 20, chunkDelayMs: 700 }
      : { text: `fake reply number ${index + 1}` }
}

test(
  'text typed while a reply streams is queued and sent after as one message',
  async () => {
    const cli = await readySession(slowWhenAsked('start slow stream'))
    await cli.typeSlowly('start slow stream')
    cli.press('enter')
    await waitUntilStreaming(cli, 'start slow stream')
    await cli.typeSlowly('queued follow up')
    cli.press('enter')
    await Bun.sleep(500)
    expect(cli.requestsWithUserText('queued follow up')).toHaveLength(0)
    await cli.waitFor(
      () => cli.requestsWithUserText('queued follow up').length > 0,
      'the queued message',
      60_000,
    )
    await Bun.sleep(2000)
    expect(cli.requestsWithUserText('queued follow up')).toHaveLength(1)
    const userTurns = cli
      .requestsWithUserText('queued follow up')[0]
      ?.messages.filter(
        message =>
          message.role === 'user' &&
          messageText(message).includes('queued follow up'),
      )
    expect(userTurns).toHaveLength(1)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Esc during a streaming reply stops it and the next message is still sent',
  async () => {
    const cli = await readySession(slowWhenAsked('stream to interrupt'))
    await cli.typeSlowly('stream to interrupt')
    cli.press('enter')
    await waitUntilStreaming(cli, 'stream to interrupt')
    cli.press('escape')
    await cli.waitForText(/Interrupted/i, 15_000)
    await Bun.sleep(1000)
    await cli.typeSlowly('after the interrupt')
    cli.press('enter')
    await cli.waitFor(
      () => cli.requestsWithUserText('after the interrupt').length === 1,
      'the next message',
    )
    await cli.waitForText('fake reply number')
    const screen = await cli.screenText()
    expect(screen).not.toContain(SLOW_REPLY_TEXT)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'a permission prompt ignores a key pressed in its first 400 ms',
  async () => {
    const cli = await readySession(({ body, index }) =>
      lastUserText(body).includes('run the command') &&
      body.messages.every(message => message.role !== 'tool')
        ? {
            toolCall: {
              name: 'Bash',
              arguments: {
                command: 'npm publish e2e-guard',
                description: 'Publish',
              },
            },
          }
        : { text: `fake reply number ${index + 1}` },
    )
    await cli.typeSlowly('run the command')
    cli.press('enter')
    await cli.waitForText(/Do you want to proceed|Yes, and/i, 60_000)
    cli.press('enter')
    await Bun.sleep(1500)
    const screen = await cli.screenText()
    expect(screen).toMatch(/Do you want to proceed|Yes, and/i)
    expect(
      cli
        .requests()
        .some(body => body.messages.some(message => message.role === 'tool')),
    ).toBe(false)
    cli.press('escape')
  },
  SCENARIO_TIMEOUT_MS,
)

test.todo(
  'the rewind menu forwards typed letters to the prompt, except j and k',
  async () => {
    const cli = await readySession()
    await cli.typeSlowly('message to rewind past')
    cli.press('enter')
    await cli.waitForText('fake reply number')
    await Bun.sleep(1000)
    cli.press('escape')
    await Bun.sleep(100)
    cli.press('escape')
    await cli.waitForText('Rewind', 10_000)
    await cli.typeSlowly('hjkey', 60)
    await Bun.sleep(500)
    cli.press('escape')
    await cli.waitForText(/❯ hey\s*$/m, 10_000)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Ctrl+C twice exits cleanly',
  async () => {
    const cli = await readySession()
    cli.press('ctrl+c')
    await Bun.sleep(200)
    cli.press('ctrl+c')
    await cli.waitFor(
      () => cli.exited() !== null,
      'the process to exit',
      30_000,
    )
    expect(cli.exited()).toBe(0)
  },
  SCENARIO_TIMEOUT_MS,
)

async function waitUntilStreaming(cli: CliSession, trigger: string) {
  await cli.waitFor(
    () => cli.requestsWithUserText(trigger).length === 1,
    'the slow request to reach the fake server',
  )
  await Bun.sleep(STREAM_SETTLE_MS)
}
