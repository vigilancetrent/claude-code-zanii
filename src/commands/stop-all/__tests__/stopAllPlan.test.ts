import { describe, expect, test } from 'bun:test'
import { buildStopAllPlan, formatStopAllReport } from '../stopAllPlan.js'

const fakeTasks = {
  a1: { type: 'local_agent', status: 'running' },
  a2: { type: 'local_agent', status: 'completed' },
  t1: { type: 'in_process_teammate', status: 'running' },
  d1: { type: 'dream', status: 'running' },
  w1: { type: 'local_workflow', status: 'running' },
  b1: { type: 'local_bash', status: 'running', kind: 'bash' },
  b2: { type: 'local_bash', status: 'running' },
  b3: { type: 'local_bash', status: 'killed' },
  m1: { type: 'local_bash', status: 'running', kind: 'monitor' },
  m2: { type: 'monitor_mcp', status: 'running' },
  r1: { type: 'remote_agent', status: 'running' },
  x1: { type: 'something_new', status: 'running' },
}

describe('buildStopAllPlan', () => {
  test('lists every running task ccz started, by kind', () => {
    const plan = buildStopAllPlan(fakeTasks, ['cron-1', 'cron-2'])
    const kindOf = Object.fromEntries(plan.targets.map(t => [t.taskId, t.kind]))
    expect(kindOf).toEqual({
      a1: 'helper agent',
      t1: 'helper agent',
      d1: 'helper agent',
      w1: 'workflow',
      b1: 'background shell task',
      b2: 'background shell task',
      m1: 'monitor',
      m2: 'monitor',
    })
    expect(plan.scheduledTaskIds).toEqual(['cron-1', 'cron-2'])
    expect(plan.cloudSessionsLeftRunning).toBe(1)
  })

  test('an empty session gives an empty plan', () => {
    expect(buildStopAllPlan({}, [])).toEqual({
      targets: [],
      scheduledTaskIds: [],
      cloudSessionsLeftRunning: 0,
    })
  })
})

describe('formatStopAllReport', () => {
  test('prints what was stopped by kind and count', () => {
    const plan = buildStopAllPlan(fakeTasks, ['cron-1'])
    const report = formatStopAllReport({
      turnCancelled: true,
      stopped: plan.targets,
      failed: [],
      scheduledTasksRemoved: 1,
      cloudSessionsLeftRunning: plan.cloudSessionsLeftRunning,
    })
    expect(report).toBe(
      'Stopped: the current turn, 3 helper agents, 1 workflow, 2 background shell tasks, 2 monitors, 1 scheduled task.\nLeft running: 1 cloud session. Stop them from /tasks.',
    )
  })

  test('says so when nothing was running and names failures', () => {
    expect(
      formatStopAllReport({
        turnCancelled: false,
        stopped: [],
        failed: [],
        scheduledTasksRemoved: 0,
        cloudSessionsLeftRunning: 0,
      }),
    ).toBe('Nothing was running in this session.')
    expect(
      formatStopAllReport({
        turnCancelled: false,
        stopped: [],
        failed: [{ taskId: 'b9', taskType: 'local_bash', kind: 'monitor' }],
        scheduledTasksRemoved: 0,
        cloudSessionsLeftRunning: 0,
      }),
    ).toContain('Could not stop 1 task: b9')
  })
})
