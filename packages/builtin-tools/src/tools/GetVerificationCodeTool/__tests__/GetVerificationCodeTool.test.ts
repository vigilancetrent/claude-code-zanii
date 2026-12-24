import { beforeEach, describe, expect, mock, test } from 'bun:test'
import { logMock } from '../../../../../../tests/mocks/log'
import { getEmptyToolPermissionContext } from 'src/Tool.js'
import type { PermissionMode } from 'src/types/permissions.js'
import { createFakeWorld, fakeClients, minutesAgo } from './fakeClients'

mock.module('src/utils/log.ts', logMock)

const { hasPermissionsToUseTool } = await import(
  'src/utils/permissions/permissions.js'
)
const {
  GetVerificationCodeTool,
  clearPendingVerificationApprovals,
  isVerificationCodeToolAvailable,
} = await import('../GetVerificationCodeTool')

const TAB_ID = 42
const CODE = '482913'
const MODES: PermissionMode[] = [
  'default',
  'acceptEdits',
  'auto',
  'bypassPermissions',
  'plan',
]

function githubWorld() {
  return createFakeWorld('https://accounts.github.com/login/verify', [
    {
      id: 'm1',
      from: 'GitHub <noreply@github.com>',
      subject: 'Your GitHub launch code',
      body: `Your verification code is ${CODE}.`,
      date: minutesAgo(1),
    },
  ])
}

function makeContext(
  world: ReturnType<typeof githubWorld>,
  mode: PermissionMode,
  allowRules: string[] = [],
) {
  const toolPermissionContext = {
    ...getEmptyToolPermissionContext(),
    mode,
    isBypassPermissionsModeAvailable: true,
    alwaysAllowRules: { localSettings: allowRules },
  }
  const appState = {
    toolPermissionContext,
    mcp: { clients: fakeClients(world, TAB_ID) },
  }
  return {
    abortController: new AbortController(),
    getAppState: () => appState,
    setAppState: () => {},
    options: { tools: [], mcpClients: appState.mcp.clients },
    messages: [],
  } as any
}

beforeEach(() => clearPendingVerificationApprovals())

describe('availability', () => {
  test('needs both zanii gmail search and chrome tools', () => {
    expect(
      isVerificationCodeToolAvailable([
        'mcp__zanii-connect__gmail_search',
        'mcp__claude-in-chrome__computer',
      ]),
    ).toBe(true)
    expect(
      isVerificationCodeToolAvailable(['mcp__zanii-connect__gmail_search']),
    ).toBe(false)
    expect(
      isVerificationCodeToolAvailable(['mcp__claude-in-chrome__computer']),
    ).toBe(false)
  })
})

describe('permission decision', () => {
  for (const mode of MODES) {
    test(`always asks in ${mode} mode, even with an allow rule`, async () => {
      const world = githubWorld()
      const decision = await hasPermissionsToUseTool(
        GetVerificationCodeTool,
        { tabId: TAB_ID },
        makeContext(world, mode, ['GetVerificationCode']),
        {} as any,
        'tool-use-1',
      )
      expect(decision.behavior).toBe('ask')
      expect((decision as { message?: string }).message).toBe(
        'Enter the verification code from github.com into github.com?',
      )
      expect(JSON.stringify(decision)).not.toContain(CODE)
      expect(world.typed).toEqual([])
    })
  }

  test('the tool declares itself bypass immune', () => {
    expect(GetVerificationCodeTool.requiresUserInteraction?.()).toBe(true)
  })
})

describe('call', () => {
  test('types the code after approval and never returns it', async () => {
    const world = githubWorld()
    const context = makeContext(world, 'default')
    await GetVerificationCodeTool.checkPermissions({ tabId: TAB_ID }, context)
    const result = await GetVerificationCodeTool.call(
      { tabId: TAB_ID },
      context,
    )
    expect(world.typed).toEqual([CODE])
    const block = GetVerificationCodeTool.mapToolResultToToolResultBlockParam(
      result.data,
      'tool-use-1',
    )
    expect(block.content).toBe('Entered the verification code from github.com.')
    expect(JSON.stringify(result)).not.toContain(CODE)
    expect(JSON.stringify(block)).not.toContain(CODE)
    expect(JSON.stringify(world.zaniiCalls)).not.toContain(CODE)
  })

  test('call without a fresh approval enters nothing', async () => {
    const world = githubWorld()
    const result = await GetVerificationCodeTool.call(
      { tabId: TAB_ID },
      makeContext(world, 'default'),
    )
    expect(world.typed).toEqual([])
    expect(result.data.message).toContain('Nothing was entered')
  })

  test('refuses when the tab moved to another site after approval', async () => {
    const world = githubWorld()
    const context = makeContext(world, 'default')
    await GetVerificationCodeTool.checkPermissions({ tabId: TAB_ID }, context)
    world.tabUrl = 'https://github.com.evil.io/verify'
    const result = await GetVerificationCodeTool.call(
      { tabId: TAB_ID },
      context,
    )
    expect(world.typed).toEqual([])
    expect(result.data.message).toBe(
      'The tab is no longer on github.com. Nothing was entered.',
    )
  })

  test('stale or foreign emails are refused with a plain message', async () => {
    const world = githubWorld()
    world.emails = [
      { ...world.emails[0]!, date: minutesAgo(10) },
      {
        ...world.emails[0]!,
        from: 'noreply@github.com.evil.io',
        date: minutesAgo(1),
      },
    ]
    const decision = await GetVerificationCodeTool.checkPermissions(
      { tabId: TAB_ID },
      makeContext(world, 'default'),
    )
    expect(decision.behavior).toBe('deny')
    expect((decision as { message?: string }).message).toBe(
      'No email from github.com arrived in the last 5 minutes.',
    )
  })
})
