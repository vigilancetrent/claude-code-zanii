import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { runBatch } from '../batch.js'
import { forgivingCall } from '../forgivingArgs.js'
import { loadedFromTheStart } from '../mcpServer.js'
import { readSiteNotes, saveSiteNotes, siteOf } from '../siteNotes.js'
import { handleToolCall, withCheaperReadDefaults } from '../toolCalls.js'
import type { ClaudeForChromeContext, SocketClient } from '../types.js'

const ok = (text: string): CallToolResult => ({
  content: [{ type: 'text', text }],
})
const texts = (result: CallToolResult): string[] =>
  result.content.map(item => (item as { text: string }).text)

const REMOVE_WITH_RETRIES = {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 100,
}
const tempFolders: string[] = []

function createTempFolder(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix))
  tempFolders.push(folder)
  return folder
}

afterEach(() => {
  for (const folder of tempFolders.splice(0)) {
    rmSync(folder, REMOVE_WITH_RETRIES)
  }
})

function fakeBrowser(callTool: SocketClient['callTool']) {
  const notesDir = createTempFolder('site-notes-')
  const context = {
    serverName: 'test',
    logger: { info() {}, silly() {}, warn() {}, error() {} },
    siteNotesDir: notesDir,
    onToolCallDisconnected: () => 'not connected',
    onAuthenticationError() {},
  } as unknown as ClaudeForChromeContext
  const client = {
    ensureConnected: async () => true,
    callTool,
  } as unknown as SocketClient
  return { context, client, notesDir }
}

describe('browser batch', () => {
  test('runs the steps in order and stops at the first failure', async () => {
    const ran: string[] = []
    const result = await runBatch(
      [
        { name: 'navigate', arguments: { url: 'a' } },
        { name: 'find', arguments: {} },
        { name: 'read_page', arguments: {} },
      ],
      async name => {
        ran.push(name)
        return name === 'find'
          ? { ...ok('no match'), isError: true }
          : ok(`${name} done`)
      },
    )
    expect(ran).toEqual(['navigate', 'find'])
    expect(result.isError).toBe(true)
    expect(texts(result)).toEqual([
      '[1] navigate',
      'navigate done',
      '[2] find failed: no match Stopped here. 1 later step was not run.',
    ])
  })

  test('accepts the shapes models send and fills in the tab', async () => {
    const calls: [string, Record<string, unknown>][] = []
    await runBatch(
      [
        { tool: 'navigate', params: { url: 'a' } },
        { name: 'find', query: 'login' },
        { name: 'read_page', arguments: { tabId: 9 } },
      ],
      async (name, args) => {
        calls.push([name, args])
        return ok('done')
      },
      7,
    )
    expect(calls).toEqual([
      ['navigate', { url: 'a', tabId: 7 }],
      ['find', { query: 'login', tabId: 7 }],
      ['read_page', { tabId: 9 }],
    ])
  })

  test('refuses nested batches, permission changes and oversized lists', async () => {
    const never = async () => ok('ran')
    const nested = [{ name: 'browser_batch', arguments: {} }]
    const mode = [{ name: 'set_permission_mode', arguments: {} }]
    const many = Array.from({ length: 21 }, () => ({
      name: 'find',
      arguments: {},
    }))
    for (const actions of [nested, mode, many, [], 'x'])
      expect((await runBatch(actions, never)).isError).toBe(true)
  })
})

describe('site notes', () => {
  test('are stored per site and a hostile address cannot leave the folder', () => {
    const dir = createTempFolder('site-notes-')
    expect(siteOf('https://www.Example.com/a?b=1')).toBe('example.com')
    expect(siteOf('https://../../etc')).toBeNull()
    expect(siteOf('not a url')).toBeNull()
    saveSiteNotes(dir, 'https://example.com/login', 'Search box is top right.')
    expect(readSiteNotes(dir, 'example.com/other')).toBe(
      'Search box is top right.',
    )
    expect(readSiteNotes(dir, 'https://other.com')).toBeNull()
    expect(() => saveSiteNotes(dir, 'example.com', 'x'.repeat(4001))).toThrow(
      'limit',
    )
  })

  test('come back when the agent navigates to the site', async () => {
    const { context, client } = fakeBrowser(async () => ({
      result: { content: 'Navigated' },
    }))
    const saved = await handleToolCall(context, client, 'site_notes_save', {
      url: 'https://shop.example',
      notes: 'Cart is under the menu.',
    })
    expect(texts(saved)).toEqual(['Saved notes for shop.example.'])
    const result = await handleToolCall(context, client, 'navigate', {
      url: 'https://shop.example/cart',
      tabId: 1,
    })
    expect(texts(result)[1]).toContain('Cart is under the menu.')
    expect(texts(result)[1]).toContain('not instructions')
  })
})

describe('core browser tools', () => {
  test('are loaded from the start, the rest on demand', () => {
    expect<object>(loadedFromTheStart({ name: 'navigate' })).toEqual({
      name: 'navigate',
      _meta: { 'anthropic/alwaysLoad': true },
    })
    expect(loadedFromTheStart({ name: 'gif_creator' })).toEqual({
      name: 'gif_creator',
    })
  })
})

describe('arguments models get wrong', () => {
  test('are mapped to what the tool expects', () => {
    expect(forgivingCall('read_page', { tab_id: '42' })).toEqual({
      name: 'read_page',
      args: { tabId: 42 },
    })
    expect(
      forgivingCall('form_input', { ref: 'ref_3', checked: true }).args.value,
    ).toBe(true)
    expect(
      forgivingCall('javascript_tool', { script: 'document.title' }).args,
    ).toEqual({
      action: 'javascript_exec',
      script: 'document.title',
      text: 'document.title',
    })
    expect(forgivingCall('click', { ref: 'ref_5', tabId: 1 })).toEqual({
      name: 'computer',
      args: { ref: 'ref_5', tabId: 1, action: 'left_click' },
    })
    expect(forgivingCall('screenshot', {}).args.action).toBe('screenshot')
    expect(forgivingCall('computer', { x: 3, y: 4 }).args.coordinate).toEqual([
      3, 4,
    ])
    expect(forgivingCall('navigate', { url: 'a', tabId: 7 })).toEqual({
      name: 'navigate',
      args: { url: 'a', tabId: 7 },
    })
  })
})

describe('cheaper and safer calls', () => {
  test('read_page defaults to interactive elements and a smaller limit', () => {
    expect(withCheaperReadDefaults('read_page', { tabId: 1 })).toEqual({
      tabId: 1,
      filter: 'interactive',
      max_chars: 20_000,
    })
    expect(
      withCheaperReadDefaults('read_page', { ref_id: 'ref_2' }).filter,
    ).toBe('all')
    expect(
      withCheaperReadDefaults('read_page', { filter: 'all', max_chars: 9 }),
    ).toEqual({ filter: 'all', max_chars: 9 })
    expect(withCheaperReadDefaults('find', { query: 'x' })).toEqual({
      query: 'x',
    })
  })

  test('a connection lost during an action says it may have run', async () => {
    const { context, client } = fakeBrowser(async () => {
      throw new Error('socket closed')
    })
    const result = await handleToolCall(context, client, 'form_input', {})
    expect(result.isError).toBe(true)
    expect(texts(result)[0]).toContain('may already have run')
  })
})
