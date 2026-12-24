import { describe, expect, test } from 'bun:test'
import type { AppState } from '../../state/AppState'
import { selectBackgroundAgentTasks } from '../useBackgroundAgentTasks'

const tasks = {
  b: {
    id: 'b',
    type: 'local_agent',
    agentType: 'general-purpose',
    status: 'running',
    startTime: 2,
  },
  a: {
    id: 'a',
    type: 'local_agent',
    agentType: 'general-purpose',
    status: 'running',
    startTime: 1,
  },
  main: {
    id: 'main',
    type: 'local_agent',
    agentType: 'main-session',
    status: 'running',
    startTime: 0,
  },
} as unknown as AppState['tasks']

describe('selectBackgroundAgentTasks', () => {
  test('lists background agents in start order when the agent panel is off', () => {
    expect(
      selectBackgroundAgentTasks(tasks, Date.now(), false).map(t => t.id),
    ).toEqual(['a', 'b'])
  })

  test('is empty when the agent panel is on, so agents are not listed twice', () => {
    expect(selectBackgroundAgentTasks(tasks, Date.now(), true)).toEqual([])
  })
})
