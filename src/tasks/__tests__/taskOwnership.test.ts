import { describe, expect, test } from 'bun:test'
import { isTaskOwnedByAgent } from '../taskOwnership'

const tasks = {
  a1: { type: 'local_agent', agentId: 'a1' },
  a2: { type: 'local_agent', agentId: 'a2' },
  child: { type: 'local_agent', agentId: 'child', parentAgentId: 'a1' },
  grandchild: {
    type: 'local_agent',
    agentId: 'grandchild',
    parentAgentId: 'child',
  },
  shell: { type: 'local_bash', agentId: 'child' },
  mainShell: { type: 'local_bash' },
}

describe('isTaskOwnedByAgent', () => {
  test('main thread owns every task', () => {
    expect(isTaskOwnedByAgent(tasks, tasks.a2, undefined)).toBe(true)
  })

  test('agent owns tasks it started', () => {
    expect(isTaskOwnedByAgent(tasks, tasks.child, 'a1')).toBe(true)
  })

  test('agent owns tasks started by its descendants', () => {
    expect(isTaskOwnedByAgent(tasks, tasks.grandchild, 'a1')).toBe(true)
    expect(isTaskOwnedByAgent(tasks, tasks.shell, 'a1')).toBe(true)
  })

  test('denies a sibling task', () => {
    expect(isTaskOwnedByAgent(tasks, tasks.child, 'a2')).toBe(false)
    expect(isTaskOwnedByAgent(tasks, tasks.a2, 'a1')).toBe(false)
  })

  test('denies main thread tasks and itself', () => {
    expect(isTaskOwnedByAgent(tasks, tasks.mainShell, 'a1')).toBe(false)
    expect(isTaskOwnedByAgent(tasks, tasks.a1, 'a1')).toBe(false)
  })

  test('stops on a creator cycle', () => {
    const cyclic = {
      x: { type: 'local_agent', parentAgentId: 'y' },
      y: { type: 'local_agent', parentAgentId: 'x' },
    }
    expect(isTaskOwnedByAgent(cyclic, cyclic.x, 'z')).toBe(false)
  })
})
