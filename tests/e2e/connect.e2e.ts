import { afterEach, expect, test } from 'bun:test'
import {
  type ChatRequest,
  type CliSession,
  FAKE_APPROVAL_URL,
  FAKE_EMAIL_SUBJECT,
  FAKE_GMAIL_EMAIL,
  type FakeReply,
  lastUserText,
  messageText,
  type ReplyContext,
  start,
} from './harness.ts'

const SCENARIO_TIMEOUT_MS = 240_000
const LIST_TOOL = 'mcp__zanii-connect__gmail_listEmails'
const SEND_TOOL = 'mcp__zanii-connect__gmail_sendEmail'
const SHEETS_TOOL = 'mcp__zanii-connect__sheets_readRange'
const CALENDAR_TOOL = 'mcp__zanii-connect__calendar_listEvents'
const LIST_TRIGGER = 'list my inbox'
const SEND_TRIGGER = 'send the report'
const DONE_TEXT = 'zanii turn finished'

const zaniiSettings = {
  permissions: { defaultMode: 'default', allow: ['mcp__zanii-connect'] },
  zaniiConnect: { tools: ['gmail.*', 'calendar.*'] },
}

let session: CliSession | null = null

afterEach(async () => {
  await session?.stop()
  session = null
})

function offeredToolText(body: ChatRequest): string {
  return JSON.stringify(body)
}

function lastMessageIsToolResult(body: ChatRequest): boolean {
  return body.messages[body.messages.length - 1]?.role === 'tool'
}

function scriptedReply(trigger: string, toolName: string) {
  return ({ body }: ReplyContext): FakeReply => {
    if (lastMessageIsToolResult(body)) return { text: DONE_TEXT }
    if (lastUserText(body).includes(trigger))
      return {
        text: 'calling zanii',
        toolCall: {
          name: toolName,
          arguments: { connection_id: 'conn_gmail_1' },
        },
      }
    return { text: 'ok' }
  }
}

async function submit(current: CliSession, text: string) {
  await current.typeSlowly(text)
  await Bun.sleep(300)
  current.press('enter')
}

test(
  '/connect lists the linked gmail account',
  async () => {
    session = await start({ fakeZaniiConnect: true, settings: zaniiSettings })
    await session.waitForReady()
    await submit(session, '/connect')
    const screen = await session.waitForText(FAKE_GMAIL_EMAIL)
    expect(screen).toContain('API key (ZANII_CONNECT_API_KEY): set')
    expect(screen).toContain('gmail.*, calendar.*')
    expect(screen).not.toContain('test-key')
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'tool filter hides sheets and listEmails returns data to the model',
  async () => {
    session = await start({
      fakeZaniiConnect: true,
      settings: zaniiSettings,
      reply: scriptedReply(LIST_TRIGGER, LIST_TOOL),
    })
    await session.waitForReady()
    await submit(session, LIST_TRIGGER)
    await session.waitForText(DONE_TEXT)
    const requests = session.requestsWithUserText(LIST_TRIGGER)
    const first = requests[0]
    expect(first).toBeDefined()
    const offered = offeredToolText(first!)
    expect(offered).toContain(LIST_TOOL)
    expect(offered).toContain(CALENDAR_TOOL)
    expect(offered).not.toContain(SHEETS_TOOL)
    expect(offered).not.toContain('readRange')
    const followUp = session.requests().find(lastMessageIsToolResult)
    expect(followUp).toBeDefined()
    const toolMessage = followUp!.messages[followUp!.messages.length - 1]!
    expect(messageText(toolMessage)).toContain(FAKE_EMAIL_SUBJECT)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'sendEmail pending approval shows the approval link',
  async () => {
    session = await start({
      fakeZaniiConnect: true,
      settings: zaniiSettings,
      reply: scriptedReply(SEND_TRIGGER, SEND_TOOL),
    })
    await session.waitForReady()
    await submit(session, SEND_TRIGGER)
    const screen = await session.waitForText('Needs your approval')
    expect(screen.replace(/\s+/g, '')).toContain(FAKE_APPROVAL_URL)
    await session.waitForText(DONE_TEXT)
    const followUp = session.requests().find(lastMessageIsToolResult)
    const toolMessage = followUp!.messages[followUp!.messages.length - 1]!
    expect(messageText(toolMessage)).toContain('pending_approval')
  },
  SCENARIO_TIMEOUT_MS,
)
