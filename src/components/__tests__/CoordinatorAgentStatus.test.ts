import { describe, expect, test } from 'bun:test'
import {
  getVisibleAgentTasks,
  hasRecentlyCompletedAgents,
} from '../CoordinatorAgentStatus'

function agent(id: string, fields: Record<string, unknown>) {
  return {
    id,
    type: 'local_agent',
    agentType: 'general-purpose',
    startTime: 0,
    ...fields,
  }
}

describe('getVisibleAgentTasks', () => {
  test('hides successful agents, keeps failed, killed, running and retained ones in start order', () => {
    const tasks = {
      done: agent('done', {
        status: 'completed',
        evictAfter: Date.now() + 30_000,
        startTime: 1,
      }),
      viewed: agent('viewed', {
        status: 'completed',
        retain: true,
        startTime: 2,
      }),
      failed: agent('failed', {
        status: 'failed',
        evictAfter: Date.now() + 30_000,
        startTime: 4,
      }),
      run: agent('run', { status: 'running', startTime: 3 }),
      dismissed: agent('dismissed', {
        status: 'killed',
        evictAfter: 0,
        startTime: 5,
      }),
    } as any
    expect(getVisibleAgentTasks(tasks).map(t => t.id)).toEqual([
      'viewed',
      'run',
      'failed',
    ])
  })
})

describe('hasRecentlyCompletedAgents', () => {
  test('is true only while a hidden successful agent is retained', () => {
    expect(
      hasRecentlyCompletedAgents({
        a: agent('a', { status: 'completed', evictAfter: 1 }),
      } as any),
    ).toBe(true)
    expect(
      hasRecentlyCompletedAgents({
        a: agent('a', { status: 'failed', evictAfter: 1 }),
      } as any),
    ).toBe(false)
    expect(
      hasRecentlyCompletedAgents({
        a: agent('a', { status: 'completed', retain: true }),
      } as any),
    ).toBe(false)
    expect(hasRecentlyCompletedAgents({})).toBe(false)
  })
})
