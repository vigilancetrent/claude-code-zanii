import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getSystemPrompt } from '../../src/constants/prompts.ts'
import { getEmptyToolPermissionContext } from '../../src/Tool.ts'
import { getTools } from '../../src/tools.ts'
import {
  getModelUsage,
  getTotalCostUSD,
  resetCostState,
} from '../../src/bootstrap/state.ts'
import envPaths from 'env-paths'
import { mayStartMcpServer } from '../../src/conductor/jobMcpServers.ts'
import { projectSettingsForRun } from '../../src/conductor/managedSettings.ts'
import { isManagedRun } from '../../src/conductor/managedState.ts'
import { CACHE_PATHS } from '../../src/utils/cachePaths.ts'
import { subprocessEnv } from '../../src/utils/subprocessEnv.ts'
import { isZaniiEnabled } from '../../src/utils/zaniiAgent.ts'
import { parseConductorJob } from '../../src/conductor/jobFile.ts'
import {
  conductorChoosesSections,
  conductorFirstPrompt,
  conductorGrantRulesSection,
  conductorRecordMainText,
  conductorRecordTool,
  conductorSection,
  conductorCheckToolCall,
  resetConductorSessionForTests,
  startConductorSession,
  writeConductorFinal,
} from '../../src/conductor/session.ts'
import { collectEvidence, evidenceNote } from '../../src/utils/agentEvidence.ts'
import { PROMPT_SECTIONS } from '../../src/conductor/promptSections.ts'
import {
  clearSystemPromptSections,
  resolveSystemPromptSections,
  systemPromptSection,
} from '../../src/constants/systemPromptSections.ts'
import { query } from '../../src/query.ts'
import { clearOpenAIClientCache } from '../../src/services/api/openai/client.ts'
import { queryModelOpenAI } from '../../src/services/api/openai/index.ts'
import { FallbackTriggeredError } from '../../src/services/api/withRetry.ts'
import { createUserMessage } from '../../src/utils/messages.ts'
import { asSystemPrompt } from '../../src/utils/systemPromptType.ts'

const AGENT_PROMPT = 'You are Reviewer, a Zanii Conductor agent.'
const folders: string[] = []
process.env.ANTHROPIC_API_KEY ??= 'test-placeholder-key'
;(globalThis as unknown as { MACRO: Record<string, string> }).MACRO ??= {
  VERSION: 'test',
  ISSUES_EXPLAINER: 'report issues',
  PACKAGE_URL: 'ccz',
  FEEDBACK_CHANNEL: 'issues',
  BUILD_TIME: '',
  README_URL: '',
  NATIVE_PACKAGE_URL: '',
  VERSION_CHANGELOG: '',
}

function toolNames(): string[] {
  return getTools(getEmptyToolPermissionContext()).map(tool => tool.name)
}

async function promptText(): Promise<string> {
  return (
    await getSystemPrompt(getTools(getEmptyToolPermissionContext()), 'qwen4')
  ).join('\n')
}

const conductorLines: string[] = []

async function startJob(extra: Record<string, unknown> = {}): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'ccz-switch-'))
  folders.push(folder)
  const job = parseConductorJob(
    JSON.stringify({
      version: 2,
      job_id: 'q-off',
      attempt: 1,
      events_path: join(folder, 'events.jsonl'),
      agent: {
        system_prompt: AGENT_PROMPT,
        lessons: ['Lesson one.'],
        tools: ['Read', 'Bash'],
      },
      ...extra,
    }),
  )
  await startConductorSession(job, 'test', {
    writeLine: line => conductorLines.push(line),
  })
}

const PRICED_MODEL = 'claude-sonnet-4-5'
const CHUNKS = [
  { choices: [{ index: 0, delta: { role: 'assistant', content: 'hello' } }] },
  { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
  { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } },
]

function startChatServer() {
  const headerNames: string[][] = []
  const otherPaths: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (!pathname.endsWith('/chat/completions')) {
        otherPaths.push(pathname)
        return new Response('not found', { status: 404 })
      }
      headerNames.push([...request.headers.keys()])
      const parts = CHUNKS.map(chunk =>
        JSON.stringify({ id: 'x', model: PRICED_MODEL, ...chunk }),
      )
      return new Response(
        [...parts, '[DONE]'].map(part => `data: ${part}\n\n`).join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  return { server, headerNames, otherPaths }
}

async function askOnce(): Promise<unknown[]> {
  clearOpenAIClientCache()
  const outputs: unknown[] = []
  for await (const output of queryModelOpenAI(
    [createUserMessage({ content: 'hi' })],
    asSystemPrompt(['system']),
    [],
    new AbortController().signal,
    {
      model: PRICED_MODEL,
      querySource: 'sdk',
      agents: [],
      mcpTools: [],
      isNonInteractiveSession: true,
      hasAppendSystemPrompt: false,
      getToolPermissionContext: async () => getEmptyToolPermissionContext(),
    } as unknown as Parameters<typeof queryModelOpenAI>[4],
  )) {
    outputs.push(output)
  }
  return outputs
}

function withoutRandomParts(outputs: unknown[]): unknown {
  return JSON.parse(
    JSON.stringify(outputs, (key, value) =>
      ['uuid', 'timestamp', 'ttftMs', 'id'].includes(key) ? undefined : value,
    ),
  )
}

async function runWithOverloadedModel() {
  const appState = {
    toolPermissionContext: getEmptyToolPermissionContext(),
    mcp: { tools: [], clients: [] },
    sessionHooks: new Map(),
    tasks: {},
    todos: {},
  }
  const modelsAsked: string[] = []
  const run = query({
    messages: [createUserMessage({ content: 'start' })],
    systemPrompt: asSystemPrompt([]),
    userContext: {},
    systemContext: {},
    canUseTool: async () => ({ behavior: 'allow' }),
    toolUseContext: {
      options: {
        commands: [],
        mainLoopModel: 'first-model',
        tools: [],
        thinkingConfig: { type: 'disabled' },
        mcpClients: [],
        mcpResources: {},
        isNonInteractiveSession: true,
        agentDefinitions: { activeAgents: [], allowedAgentTypes: [] },
      },
      abortController: new AbortController(),
      readFileState: new Map(),
      getAppState: () => appState,
      setAppState: () => {},
      setInProgressToolUseIDs: () => {},
      setResponseLength: () => {},
      messages: [],
    },
    querySource: 'sdk',
    fallbackModel: 'second-model',
    maxTurns: 1,
    deps: {
      uuid: () => crypto.randomUUID(),
      microcompact: async (messages: unknown) => ({ messages }),
      autocompact: async () => ({ wasCompacted: false }),
      async *callModel({ options }: { options: { model: string } }) {
        modelsAsked.push(options.model)
        if (options.model === 'first-model') {
          throw new FallbackTriggeredError('first-model', 'second-model')
        }
        yield {
          type: 'assistant',
          uuid: crypto.randomUUID(),
          message: { content: [{ type: 'text', text: 'ok' }] },
        }
      },
    },
  } as unknown as Parameters<typeof query>[0])
  let step = await run.next()
  while (!step.done) step = await run.next()
  return { modelsAsked, reason: step.value.reason }
}

afterEach(() => {
  resetConductorSessionForTests()
  conductorLines.length = 0
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true })
})

describe('Conductor switch off', () => {
  test('system prompt and tool list are unchanged without a job', async () => {
    expect(process.env.CCZ_CONDUCTOR).toBeUndefined()
    const toolsBefore = toolNames()
    const promptBefore = await promptText()
    expect(promptBefore).not.toContain('Lessons from earlier jobs')
    expect(promptBefore).toContain('You are an interactive agent')

    await startJob()
    expect([...toolNames()].sort()).toEqual(['Bash', 'Read'])
    const promptWithJob = await promptText()
    expect(promptWithJob).toContain(AGENT_PROMPT)
    expect(promptWithJob).toContain(
      '# Lessons from earlier jobs\n- Lesson one.',
    )
    expect(promptWithJob).not.toContain('You are an interactive agent')

    resetConductorSessionForTests()
    expect(toolNames()).toEqual(toolsBefore)
    expect(await promptText()).toBe(promptBefore)
  }, 60_000)

  test('naming every section gives the same prompt as naming none', async () => {
    const tools = getTools(getEmptyToolPermissionContext())
    const plain = { agent: null }
    clearSystemPromptSections()
    const normal = await getSystemPrompt(tools, 'qwen4')
    await startJob(plain)
    expect(await getSystemPrompt(tools, 'qwen4')).toEqual(normal)
    resetConductorSessionForTests()

    await startJob({ ...plain, prompt: { sections: [...PROMPT_SECTIONS] } })
    expect(await getSystemPrompt(tools, 'qwen4')).toEqual(normal)
    resetConductorSessionForTests()

    await startJob({
      ...plain,
      prompt: { sections: ['env_info_simple'] },
      grant: { gated: ['push'] },
    })
    const chosen = (await getSystemPrompt(tools, 'qwen4')).join('\n\n')
    expect(chosen).toContain('You are an interactive agent')
    expect(chosen).toContain('# Executing actions with care')
    expect(chosen).toContain('# Grants in this job')
    expect(chosen).toContain('need a grant in this job: push')
    expect(chosen).toContain('# Environment')
    expect(chosen).not.toContain('# Doing tasks')
    expect(chosen.length).toBeLessThan(normal.join('\n\n').length)
    resetConductorSessionForTests()
    expect(await getSystemPrompt(tools, 'qwen4')).toEqual(normal)
  }, 60_000)

  test('the calls in shared code do nothing without a job', async () => {
    const messages = [{ type: 'user', message: { content: 'hi' } }]
    expect(conductorFirstPrompt('hi', messages)).toBe(messages)
    expect(conductorChoosesSections()).toBe(false)
    expect(conductorGrantRulesSection()).toBeNull()
    expect(conductorSection('memory', 'text')).toBe('text')
    expect(conductorSection('memory', null)).toBeNull()
    expect(conductorSection('unattended_rules', undefined)).toBeUndefined()
    conductorRecordMainText({ message: { content: 'hi' } })
    conductorRecordTool({
      callId: '1',
      agentId: undefined,
      name: 'Bash',
      error: null,
      durationMs: 1,
      input: {},
      output: '',
    })
    writeConductorFinal()
    expect(conductorLines).toEqual([])
    const section = systemPromptSection('conductor_probe', () => 'kept')
    expect(await resolveSystemPromptSections([section])).toEqual(['kept'])
  })

  test('the reports of helpers look the same with and without a job', async () => {
    const calls = [
      {
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: '1',
              name: 'Bash',
              input: { command: 'bun test' },
            },
          ],
        },
      },
    ]
    const note = () =>
      evidenceNote(collectEvidence(calls), 'The tests pass and I fixed it.')
    const normal = note()
    expect(normal).toBe(
      '\n\n<agent-evidence>\nRecorded by ccz from the tool calls this agent made. The agent did not write this part.\nCommands run (1): `bun test`\n</agent-evidence>\n',
    )
    await startJob()
    expect(note()).toBe(normal)
  })

  test('model fallback works as before without a job and never in a job', async () => {
    const previous = process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS
    process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS = '1'
    try {
      expect(await runWithOverloadedModel()).toEqual({
        modelsAsked: ['first-model', 'second-model'],
        reason: 'completed',
      })
      await startJob()
      expect(await runWithOverloadedModel()).toEqual({
        modelsAsked: ['first-model'],
        reason: 'model_error',
      })
    } finally {
      if (previous === undefined)
        delete process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS
      else process.env.CLAUDE_CODE_DISABLE_ATTACHMENTS = previous
    }
  })

  test('receipts stay on without a job and are off in every job', async () => {
    const previousProof = process.env.ZANII_PROOF
    process.env.ZANII_PROOF = '1'
    try {
      expect(isZaniiEnabled()).toBe(true)
      await startJob()
      expect(isZaniiEnabled()).toBe(false)
      resetConductorSessionForTests()
      expect(isZaniiEnabled()).toBe(true)
      process.env.CCZ_CONDUCTOR = '1'
      expect(isZaniiEnabled()).toBe(false)
    } finally {
      delete process.env.CCZ_CONDUCTOR
      if (previousProof === undefined) delete process.env.ZANII_PROOF
      else process.env.ZANII_PROOF = previousProof
    }
  })

  test('settings, folders, MCP servers and command variables are unchanged', () => {
    const settings = { modelType: 'openai' as const, env: { HTTP_PROXY: 'x' } }
    expect(isManagedRun()).toBe(false)
    expect(projectSettingsForRun(settings)).toBe(settings)
    expect(Object.keys(subprocessEnv()).length).toBeGreaterThan(0)
    expect(
      mayStartMcpServer('any', { command: 'x', args: [], scope: 'user' }),
    ).toBe(true)
    expect(CACHE_PATHS.errors()).toStartWith(envPaths('claude-cli').cache)
  })

  test('a gated looking call is not checked and asks nothing', async () => {
    expect(
      await conductorCheckToolCall(
        'call-1',
        'Bash',
        { command: 'cat .env && git push --force' },
        '/w',
      ),
    ).toBeNull()
    expect(conductorLines).toEqual([])
  })

  test('stream output, request headers and cost totals are unchanged', async () => {
    const { server, headerNames, otherPaths } = startChatServer()
    const previousUrl = process.env.OPENAI_BASE_URL
    const previousKey = process.env.OPENAI_API_KEY
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.port}/v1`
    process.env.OPENAI_API_KEY = 'test'
    const originalFetch = globalThis.fetch
    const measure = async () => {
      resetCostState()
      const outputs = withoutRandomParts(await askOnce())
      return { outputs, cost: getTotalCostUSD(), usage: getModelUsage() }
    }
    try {
      const normal = await measure()
      expect(normal.cost).toBeGreaterThan(0)
      expect(headerNames[0]!.join()).not.toMatch(/conductor|x-ccz/)
      expect(conductorLines).toEqual([])
      expect(otherPaths).toEqual([])
      expect(globalThis.fetch).toBe(originalFetch)

      await startJob()
      expect(await measure()).toEqual(normal)
      expect(headerNames[1]!).toContain('x-conductor-job-id')
      expect(headerNames[1]!.join()).not.toContain('x-ccz')
      expect(conductorLines).toHaveLength(3)
      expect(readdirSync(folders[0]!)).toEqual(['events.jsonl'])

      resetConductorSessionForTests()
      expect(globalThis.fetch).toBe(originalFetch)
      expect(await measure()).toEqual(normal)
      expect(conductorLines).toHaveLength(3)
      expect(otherPaths).toEqual(['/tokenize'])
    } finally {
      await server.stop(true)
      clearOpenAIClientCache()
      resetCostState()
      if (previousUrl === undefined) delete process.env.OPENAI_BASE_URL
      else process.env.OPENAI_BASE_URL = previousUrl
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = previousKey
    }
  })
})
