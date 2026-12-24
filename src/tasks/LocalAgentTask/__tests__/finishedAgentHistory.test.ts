import { describe, expect, test } from 'bun:test'
import {
  appendFinishedAgent,
  FINISHED_AGENT_HISTORY_LIMIT,
  type FinishedAgentEntry,
  toFinishedAgentEntry,
} from '../finishedAgentHistory'

function entry(id: string): FinishedAgentEntry {
  return {
    id,
    agentId: id,
    label: id,
    status: 'completed',
    startTime: 0,
    endTime: 1,
  }
}

const agentTask = {
  id: 'a1',
  type: 'local_agent',
  status: 'killed',
  description: 'fix tests',
  startTime: 100,
  agentId: 'a1',
  agentType: 'Explore',
}

describe('toFinishedAgentEntry', () => {
  test('records a finished local agent', () => {
    expect(toFinishedAgentEntry(agentTask, 500)).toEqual({
      id: 'a1',
      agentId: 'a1',
      label: 'Explore: fix tests',
      status: 'stopped',
      startTime: 100,
      endTime: 500,
    })
  })

  test('ignores other task types and running agents', () => {
    expect(
      toFinishedAgentEntry({ ...agentTask, type: 'local_bash' }, 1),
    ).toBeNull()
    expect(
      toFinishedAgentEntry({ ...agentTask, status: 'running' }, 1),
    ).toBeNull()
  })
})

describe('appendFinishedAgent', () => {
  test('puts the newest entry first', () => {
    const history = appendFinishedAgent([entry('a')], entry('b'))
    expect(history.map(e => e.id)).toEqual(['b', 'a'])
  })

  test('replaces an entry with the same id', () => {
    const history = appendFinishedAgent([entry('a'), entry('b')], entry('b'))
    expect(history.map(e => e.id)).toEqual(['b', 'a'])
  })

  test('drops the oldest entries past the cap', () => {
    let history: FinishedAgentEntry[] = []
    for (let i = 0; i < FINISHED_AGENT_HISTORY_LIMIT + 5; i++) {
      history = appendFinishedAgent(history, entry(String(i)))
    }
    expect(history).toHaveLength(FINISHED_AGENT_HISTORY_LIMIT)
    expect(history[0]!.id).toBe(String(FINISHED_AGENT_HISTORY_LIMIT + 4))
    expect(history.at(-1)!.id).toBe('5')
  })
})
