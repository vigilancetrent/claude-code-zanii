import { afterEach, expect, test } from 'bun:test'
import {
  type ChatRequest,
  type CliSession,
  type FakeReply,
  lastUserText,
  type ReplyContext,
  start,
} from './harness.ts'

const SCENARIO_TIMEOUT_MS = 240_000
const KEY_SETTLE_MS = 400
const CHORD_GAP_MS = 100
const SHORT_GRACE_MS = 3000
const AGENT_DESCRIPTION = 'probe the repo'
const AGENT_PROMPT = 'investigate the fake repository'
const SPAWN_TRIGGER = 'spawn a helper'
const STEER_TEXT = 'steer toward tests'
const FIRST_TURN_TEXT = 'subagent looked around first'
const SLOW_TEXT =
  'subagent streaming words arrive slowly across many seconds here'
const DONE_TEXT = 'subagent finished quickly with result'
const TASKS_HINT = '/tasks to see subagents'
const RUNNING_ROW = /probe the repo ▶/
const STOPPED_ROW = /probe the repo ⏸/
let session: CliSession | null = null

afterEach(async () => {
  await session?.stop()
  session = null
})

type SubagentScript = (afterToolResult: boolean) => FakeReply

type AgentServer = {
  subagentRequests: ChatRequest[]
  reply: (context: ReplyContext) => FakeReply
}

const globCall = { name: 'Glob', arguments: { pattern: '*.md' } }

const fastThenSlow: SubagentScript = afterToolResult =>
  afterToolResult
    ? { text: SLOW_TEXT, chunks: 40, chunkDelayMs: 1500 }
    : { text: FIRST_TURN_TEXT, toolCall: globCall }

const slowThenTool: SubagentScript = afterToolResult =>
  afterToolResult
    ? { text: DONE_TEXT }
    : { text: SLOW_TEXT, chunks: 10, chunkDelayMs: 1500, toolCall: globCall }

const quick: SubagentScript = () => ({ text: DONE_TEXT })

const slowNoTools: SubagentScript = () => ({
  text: SLOW_TEXT,
  chunks: 10,
  chunkDelayMs: 1000,
})

function requestClass(context: ReplyContext): string {
  return context.headers.get('x-claude-code-request-class') ?? ''
}

function lastMessageIsToolResult(body: ChatRequest): boolean {
  return body.messages[body.messages.length - 1]?.role === 'tool'
}

function isSpawnTurn(context: ReplyContext): boolean {
  return (
    requestClass(context) === 'repl_main_thread' &&
    lastUserText(context.body).includes(SPAWN_TRIGGER) &&
    !lastMessageIsToolResult(context.body)
  )
}

function agentServer(script: SubagentScript): AgentServer {
  const subagentRequests: ChatRequest[] = []
  return {
    subagentRequests,
    reply: context => {
      if (requestClass(context).startsWith('agent:')) {
        subagentRequests.push(context.body)
        return script(lastMessageIsToolResult(context.body))
      }
      if (isSpawnTurn(context)) {
        return {
          toolCall: {
            name: 'Agent',
            arguments: {
              description: AGENT_DESCRIPTION,
              prompt: AGENT_PROMPT,
              subagent_type: 'general-purpose',
              run_in_background: true,
            },
          },
        }
      }
      return { text: `main reply number ${context.index + 1}` }
    },
  }
}

async function spawnAgent(
  script: SubagentScript,
  env: Record<string, string> = {},
): Promise<{ cli: CliSession; server: AgentServer }> {
  const server = agentServer(script)
  session = await start({
    reply: server.reply,
    env: { CLAUDE_CODE_GATEWAY_HINT_HEADERS: '1', ...env },
  })
  await session.waitForReady()
  await session.typeSlowly(SPAWN_TRIGGER)
  await Bun.sleep(KEY_SETTLE_MS)
  session.press('enter')
  await session.waitFor(
    () => server.subagentRequests.length > 0,
    'the first sub-agent request',
    60_000,
  )
  await session.waitForText('main reply number')
  await Bun.sleep(KEY_SETTLE_MS * 5)
  return { cli: session, server }
}

async function selectAgentRow(cli: CliSession) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if ((await cli.screenText()).includes('x to stop')) return
    cli.press('down')
    await Bun.sleep(KEY_SETTLE_MS * 2)
  }
  await cli.waitForText('x to stop', 5000)
}

async function openAgentView(cli: CliSession) {
  await selectAgentRow(cli)
  cli.press('enter')
  await cli.waitForText(AGENT_PROMPT, 30_000)
}

async function waitUntilGone(
  cli: CliSession,
  pattern: RegExp | string,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const screen = await cli.screenText()
    const present =
      typeof pattern === 'string'
        ? screen.includes(pattern)
        : pattern.test(screen)
    if (!present) return screen
    await Bun.sleep(200)
  }
  throw new Error(
    `still showing ${String(pattern)}:\n${await cli.screenText()}`,
  )
}

function toolResultRequests(server: AgentServer): ChatRequest[] {
  return server.subagentRequests.filter(lastMessageIsToolResult)
}

function requestCarries(body: ChatRequest, text: string): boolean {
  return JSON.stringify(body.messages).includes(text)
}

async function pressKillAgentsChord(cli: CliSession) {
  cli.press('ctrl+x')
  await Bun.sleep(CHORD_GAP_MS)
  cli.press('ctrl+k')
}

test(
  'a background sub-agent shows as a row in the agent panel',
  async () => {
    const { cli } = await spawnAgent(fastThenSlow)
    const screen = await cli.waitForText(RUNNING_ROW)
    expect(screen).toContain('● main')
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Enter on the selected agent row opens its live transcript',
  async () => {
    const { cli } = await spawnAgent(fastThenSlow)
    await openAgentView(cli)
    await cli.waitForText(FIRST_TURN_TEXT, 30_000)
    expect(await cli.screenText()).toMatch(RUNNING_ROW)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'a message typed while viewing an agent is sent to that agent',
  async () => {
    const { cli, server } = await spawnAgent(slowThenTool)
    await openAgentView(cli)
    await cli.typeSlowly(STEER_TEXT)
    await Bun.sleep(KEY_SETTLE_MS)
    cli.press('enter')
    await cli.waitFor(
      () =>
        server.subagentRequests.some(body => requestCarries(body, STEER_TEXT)),
      'a sub-agent request carrying the typed message',
      90_000,
    )
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'a message queued to an agent that then finishes without another tool round is delivered',
  async () => {
    const { cli, server } = await spawnAgent(slowNoTools)
    await openAgentView(cli)
    await cli.typeSlowly(STEER_TEXT)
    await Bun.sleep(KEY_SETTLE_MS)
    cli.press('enter')
    await cli.waitFor(
      () =>
        server.subagentRequests.some(body => requestCarries(body, STEER_TEXT)),
      'a resumed sub-agent request carrying the queued message',
      120_000,
    )
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'x on a selected running agent row stops it',
  async () => {
    const { cli, server } = await spawnAgent(slowThenTool)
    await selectAgentRow(cli)
    cli.type('x')
    const screen = await waitUntilGone(cli, RUNNING_ROW, 15_000)
    expect(screen).toMatch(STOPPED_ROW)
    await Bun.sleep(20_000)
    expect(toolResultRequests(server)).toHaveLength(0)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'the footer hints /tasks after an agent finishes',
  async () => {
    const { cli } = await spawnAgent(quick)
    await cli.waitForText(TASKS_HINT, 60_000)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  '/tasks lists a finished agent under Earlier in this session with its transcript',
  async () => {
    const { cli } = await spawnAgent(quick, {
      CLAUDE_CODE_TEST_PANEL_GRACE_MS: String(SHORT_GRACE_MS),
    })
    await cli.waitForText(TASKS_HINT, 60_000)
    await waitUntilGone(cli, TASKS_HINT, SHORT_GRACE_MS + 30_000)
    await cli.typeSlowly('/tasks')
    await Bun.sleep(KEY_SETTLE_MS)
    cli.press('enter')
    await cli.waitForText('Earlier in this session (1)', 30_000)
    await Bun.sleep(KEY_SETTLE_MS)
    cli.press('enter')
    await cli.waitForText('1 finished agents', 15_000)
    await cli.waitForText(`general-purpose: ${AGENT_DESCRIPTION}`, 15_000)
    await Bun.sleep(KEY_SETTLE_MS)
    cli.press('enter')
    await cli.waitForText(DONE_TEXT, 30_000)
  },
  SCENARIO_TIMEOUT_MS,
)

test(
  'Ctrl+X Ctrl+K twice stops all running agents',
  async () => {
    const { cli, server } = await spawnAgent(slowThenTool)
    await cli.waitForText(RUNNING_ROW)
    await pressKillAgentsChord(cli)
    await cli.waitForText('again to stop background agents', 5000)
    await pressKillAgentsChord(cli)
    await waitUntilGone(cli, RUNNING_ROW, 15_000)
    await Bun.sleep(20_000)
    expect(toolResultRequests(server)).toHaveLength(0)
  },
  SCENARIO_TIMEOUT_MS,
)
