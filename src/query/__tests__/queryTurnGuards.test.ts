import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { z } from 'zod/v4'
import {
  getSessionId,
  resetStateForTests,
  setIsInteractive,
} from '../../bootstrap/state.js'
import { query } from '../../query.js'
import { buildTool, getEmptyToolPermissionContext } from '../../Tool.js'
import {
  createUserMessage,
  normalizeContentFromAPI,
} from '../../utils/messages.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'

type Block = { type: string; [key: string]: unknown }

let previousAttachments: string | undefined
let ran: unknown[] = []
let answer = () => 'nothing found'

const makeTool = (name: string) =>
  buildTool({
    name,
    maxResultSizeChars: 1000,
    inputSchema: z.object({ q: z.string().optional() }),
    isReadOnly: () => true,
    async description() {
      return 'Look something up'
    },
    async prompt() {
      return 'Look something up'
    },
    renderToolUseMessage: () => null,
    async checkPermissions(input: unknown) {
      return { behavior: 'allow', updatedInput: input }
    },
    async call(input: unknown) {
      ran.push(input)
      return { data: answer() }
    },
    mapToolResultToToolResultBlockParam: (data: unknown, id: string) => ({
      type: 'tool_result',
      tool_use_id: id,
      content: String(data),
    }),
  } as never)
const lookup = makeTool('Lookup')
const todoWrite = makeTool('TodoWrite')

beforeEach(() => {
  resetStateForTests()
  setIsInteractive(false)
  previousAttachments = process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS
  process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS = '1'
  ran = []
  answer = () => 'nothing found'
})

afterEach(() => {
  resetStateForTests()
  if (previousAttachments === undefined)
    delete process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS
  else process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS = previousAttachments
})

const text = (value: string): Block => ({ type: 'text', text: value })
const useTool = (input: unknown, name = 'Lookup'): Block => ({
  type: 'tool_use',
  id: `toolu_${randomUUID()}`,
  name,
  input,
})

function assistant(blocks: Block[]) {
  return {
    type: 'assistant',
    uuid: randomUUID(),
    timestamp: new Date().toISOString(),
    message: {
      id: randomUUID(),
      type: 'message',
      role: 'assistant',
      model: 'test-model',
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
      content: normalizeContentFromAPI(blocks as never, [lookup] as never),
    },
  }
}

async function runTurn(
  reply: (call: number) => Block[],
  querySource = 'sdk',
  todos: unknown[] = [],
) {
  let appState: any = {
    toolPermissionContext: getEmptyToolPermissionContext(),
    mcp: { tools: [], clients: [] },
    sessionHooks: new Map(),
    tasks: {},
    todos: { [getSessionId()]: todos },
  }
  const sent: any[][] = []
  const generator = query({
    messages: [createUserMessage({ content: 'start' })],
    systemPrompt: asSystemPrompt([]),
    userContext: {},
    systemContext: {},
    canUseTool: async (_tool: unknown, input: unknown) => ({
      behavior: 'allow',
      updatedInput: input,
    }),
    toolUseContext: {
      options: {
        commands: [],
        mainLoopModel: 'claude-sonnet-4-5-20250929',
        tools: [lookup, todoWrite],
        thinkingConfig: { type: 'disabled' },
        mcpClients: [],
        mcpResources: {},
        isNonInteractiveSession: true,
        agentDefinitions: { activeAgents: [], allowedAgentTypes: [] },
      },
      abortController: new AbortController(),
      readFileState: new Map(),
      getAppState: () => appState,
      setAppState: (update: (state: any) => any) => {
        appState = update(appState)
      },
      setInProgressToolUseIDs: () => {},
      setResponseLength: () => {},
      updateFileHistoryState: () => {},
      updateAttributionState: () => {},
      messages: [],
    },
    querySource,
    maxTurns: 20,
    deps: {
      uuid: randomUUID,
      microcompact: async (messages: unknown[]) => ({ messages }),
      autocompact: async () => ({ consecutiveFailures: 0 }),
      callModel: async function* ({ messages }: { messages: any[] }) {
        sent.push(messages)
        yield assistant(reply(sent.length))
      },
    },
  } as never)
  const emitted: any[] = []
  let next = await generator.next()
  while (!next.done) {
    emitted.push(next.value)
    next = await generator.next()
  }
  return { reason: next.value.reason, sent, emitted }
}

describe('turn guards in the query loop', () => {
  test('a repeated call is warned about and then ends the turn', async () => {
    const turn = await runTurn(() => [useTool({ q: 'same' })])
    expect(turn.reason).toBe('repeated_tool_call')
    expect(ran).toHaveLength(6)
    expect(JSON.stringify(turn.sent[3])).toContain('Repeating it will not')
    expect(JSON.stringify(turn.sent[5])).toContain('ends this turn')
    expect(JSON.stringify(turn.emitted.at(-1))).toContain('Stopped: the model')
  })

  test('internal queries are left alone', async () => {
    const turn = await runTurn(
      call => (call < 9 ? [useTool({ q: 'same' })] : [text('')]),
      'extract_memories',
    )
    expect(turn.reason).toBe('completed')
    expect(ran).toHaveLength(8)
  })

  test('an empty reply after a tool gets one more try', async () => {
    const turn = await runTurn(call =>
      call === 1 ? [useTool({ q: 'a' })] : [text(call === 2 ? '' : 'All done')],
    )
    expect(turn.reason).toBe('completed')
    expect(turn.sent).toHaveLength(3)
    expect(JSON.stringify(turn.sent[2])).toContain('last reply was empty')
  })

  test('open tasks are pointed out before the turn ends, and a clear no is accepted', async () => {
    const todos = [
      { content: 'write docs', status: 'pending', activeForm: 'writing' },
      { content: 'code', status: 'completed', activeForm: 'coding' },
    ]
    const turn = await runTurn(
      call =>
        call === 1
          ? [useTool({ q: 'x' }, 'TodoWrite')]
          : [text(call === 2 ? 'Finished.' : 'The docs are not needed.')],
      'sdk',
      todos,
    )
    expect(turn.reason).toBe('completed')
    expect(turn.sent).toHaveLength(3)
    const reminder = JSON.stringify(turn.sent[2])
    expect(reminder).toContain('- write docs')
    expect(reminder).not.toContain('- code')
  })

  test('broken arguments never reach the tool and the model is told why', async () => {
    const turn = await runTurn(call =>
      call === 1 ? [useTool('{"q":"half of a lo')] : [text('ok')],
    )
    expect(ran).toHaveLength(0)
    const answerSent = JSON.stringify(turn.sent[1])
    expect(answerSent).toContain('were not valid JSON')
    expect(answerSent).toContain('cut off')
  })

  test('repairable arguments run normally', async () => {
    await runTurn(call => (call === 1 ? [useTool('{"q":"a",}')] : [text('ok')]))
    expect(ran).toEqual([{ q: 'a' }])
  })
})

describe('announced intent in the query loop', () => {
  const announce = () => [text('Let me run the tests.')]

  test('with the switch off the turn ends after one request', async () => {
    delete process.env.CCZ_INTENT_NUDGE
    const turn = await runTurn(announce)
    expect(turn.reason).toBe('completed')
    expect(turn.sent).toHaveLength(1)
  })

  test('with the switch on the model is nudged once', async () => {
    process.env.CCZ_INTENT_NUDGE = '1'
    try {
      const turn = await runTurn(announce)
      expect(turn.reason).toBe('completed')
      expect(turn.sent).toHaveLength(2)
      expect(JSON.stringify(turn.sent[1])).toContain('made no tool call')
    } finally {
      delete process.env.CCZ_INTENT_NUDGE
    }
  })
})
