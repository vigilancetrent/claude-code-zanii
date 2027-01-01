import { describe, expect, test } from 'bun:test'
import {
  closestToolNames,
  findServerTools,
  shortDescription,
  similarity,
} from '../missHelp.js'

const NAMES = [
  'CronCreate',
  'CronDelete',
  'CronList',
  'NotebookEdit',
  'WebFetch',
  'mcp__slack__send_message',
  'mcp__slack__list_channels',
  'mcp__my_db__query',
]

describe('closestToolNames', () => {
  test('finds a tool by a misspelt or half-remembered name', () => {
    expect(closestToolNames('CronCreat', NAMES)[0]).toBe('CronCreate')
    expect(closestToolNames('create_cron', NAMES)).toContain('CronCreate')
    expect(closestToolNames('notebook', NAMES)).toEqual(['NotebookEdit'])
    expect(closestToolNames('slak', NAMES)).toContain(
      'mcp__slack__send_message',
    )
  })

  test('returns nothing when no name is close', () => {
    expect(closestToolNames('zzzz qqqq', NAMES)).toEqual([])
    expect(closestToolNames('  ', NAMES)).toEqual([])
  })

  test('the list is small however many names are close', () => {
    const many = Array.from({ length: 100 }, (_, index) => `CronJob${index}`)
    expect(closestToolNames('cron', many).length).toBe(8)
  })
})

describe('similarity', () => {
  test('is 1 for the same word and 0 for unrelated words', () => {
    expect(similarity('cron', 'cron')).toBe(1)
    expect(similarity('cron', 'web')).toBe(0)
    expect(similarity('a', 'ab')).toBe(0)
  })
})

describe('findServerTools', () => {
  test('a server name, in any of the ways it is shown, lists its tools', () => {
    const slack = {
      server: 'slack',
      names: ['mcp__slack__send_message', 'mcp__slack__list_channels'],
      total: 2,
    }
    expect(findServerTools('slack', NAMES)).toEqual(slack)
    expect(findServerTools('Slack', NAMES)).toEqual(slack)
    expect(findServerTools('mcp__slack', NAMES)).toEqual(slack)
    expect(findServerTools('mcp__slack__*', NAMES)).toEqual(slack)
    expect(findServerTools('mcp__slack__* (2 tools)', NAMES)).toEqual(slack)
    expect(findServerTools('my db', NAMES)?.names).toEqual([
      'mcp__my_db__query',
    ])
  })

  test('other words are not taken for a server name', () => {
    expect(findServerTools('slack send', NAMES)).toBeUndefined()
    expect(findServerTools('cron', NAMES)).toBeUndefined()
    expect(findServerTools('', NAMES)).toBeUndefined()
  })

  test('a server with many tools is listed up to a limit, with the total', () => {
    const many = Array.from({ length: 90 }, (_, index) => `mcp__big__t${index}`)
    const found = findServerTools('big', many)
    expect(found?.total).toBe(90)
    expect(found?.names.length).toBe(40)
  })
})

describe('shortDescription', () => {
  test('flattens whitespace and cuts long text', () => {
    expect(shortDescription('Does  a\n thing.')).toBe('Does a thing.')
    expect(shortDescription('x'.repeat(900)).length).toBe(403)
  })
})
