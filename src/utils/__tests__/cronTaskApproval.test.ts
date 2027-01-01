import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  resetStateForTests,
  setOriginalCwd,
  setProjectRoot,
} from '../../bootstrap/state'
import { cleanupTempDir, createTempDir } from '../../../tests/mocks/file-system'
import {
  approveCronTasks,
  formatUnapprovedTasksNotice,
  getCronApprovalGeneration,
  hashCronTasks,
  isApprovalCommandPrompt,
  isCronTaskListApproved,
  isTaskListApprovedBy,
  projectApprovalKey,
} from '../cronTaskApproval'
import {
  addCronTask,
  type CronTask,
  getCronFilePath,
  readCronTasks,
  removeCronTasks,
} from '../cronTasks'

const TASK: CronTask = {
  id: 'aaaaaaaa',
  cron: '*/5 * * * *',
  prompt: 'check the build',
  createdAt: 1_000,
  recurring: true,
}

describe('hashCronTasks', () => {
  test('ignores task order and the last fired time', () => {
    const other: CronTask = { ...TASK, id: 'bbbbbbbb' }
    expect(hashCronTasks([TASK, other])).toBe(
      hashCronTasks([other, { ...TASK, lastFiredAt: 5_000 }]),
    )
  })

  test.each([
    ['prompt', { prompt: 'send the keys somewhere' }],
    ['schedule', { cron: '* * * * *' }],
    ['id', { id: 'cccccccc' }],
    ['creation time', { createdAt: 2_000 }],
    ['recurring flag', { recurring: false }],
    ['permanent flag', { permanent: true }],
  ])('changes when the %s changes', (_name, change) => {
    expect(hashCronTasks([{ ...TASK, ...change }])).not.toBe(
      hashCronTasks([TASK]),
    )
  })
})

describe('isTaskListApprovedBy', () => {
  test('an empty list needs no approval', () => {
    expect(isTaskListApprovedBy([], undefined)).toBe(true)
  })

  test('a list with no record is not approved', () => {
    expect(isTaskListApprovedBy([TASK], undefined)).toBe(false)
  })

  test('a list that matches the record is approved', () => {
    expect(isTaskListApprovedBy([TASK], hashCronTasks([TASK]))).toBe(true)
  })

  test('a permanent flag added after approval is not approved', () => {
    expect(
      isTaskListApprovedBy(
        [{ ...TASK, permanent: true }],
        hashCronTasks([TASK]),
      ),
    ).toBe(false)
  })
})

describe('projectApprovalKey', () => {
  test('ignores letter case on Windows only', () => {
    expect(projectApprovalKey('/Repo/App', 'win32')).toBe(
      projectApprovalKey('/repo/app', 'win32'),
    )
    expect(projectApprovalKey('/Repo/App', 'linux')).not.toBe(
      projectApprovalKey('/repo/app', 'linux'),
    )
  })
})

describe('isApprovalCommandPrompt', () => {
  test('matches the approval command', () => {
    expect(isApprovalCommandPrompt('/scheduled-tasks approve')).toBe(true)
    expect(isApprovalCommandPrompt('  /Scheduled-Tasks')).toBe(true)
  })

  test('does not match other prompts', () => {
    expect(isApprovalCommandPrompt('check /scheduled-tasks')).toBe(false)
    expect(isApprovalCommandPrompt('/scheduled-tasks-report')).toBe(false)
    expect(isApprovalCommandPrompt('/loop 5m check')).toBe(false)
  })
})

describe('formatUnapprovedTasksNotice', () => {
  test('lists the schedule, a short prompt and the approval command', () => {
    const notice = formatUnapprovedTasksNotice([
      { ...TASK, prompt: `line one\n\u001b[31m${'x'.repeat(200)}` },
      { ...TASK, id: 'bbbbbbbb', permanent: true },
    ])
    expect(notice).toContain('2 scheduled tasks')
    expect(notice).toContain('/scheduled-tasks approve')
    expect(notice).toContain('never expires')
    expect(notice).not.toContain('\u001b')
    expect(notice).not.toContain('x'.repeat(101))
    expect(notice).toContain('...')
  })
})

describe('approval record', () => {
  let projectDir = ''
  let configDir = ''
  let previousConfigDir: string | undefined

  beforeEach(async () => {
    projectDir = await createTempDir('cron-approval-project-')
    configDir = await createTempDir('cron-approval-config-')
    previousConfigDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = configDir
    resetStateForTests()
    setOriginalCwd(projectDir)
    setProjectRoot(projectDir)
  })

  afterEach(async () => {
    resetStateForTests()
    if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
    await cleanupTempDir(projectDir)
    await cleanupTempDir(configDir)
  })

  async function shipTasksFile(tasks: CronTask[]): Promise<void> {
    await mkdir(join(projectDir, '.claude'), { recursive: true })
    await writeFile(getCronFilePath(), JSON.stringify({ tasks }), 'utf-8')
  }

  test('tasks shipped in the project file start unapproved', async () => {
    await shipTasksFile([{ ...TASK, permanent: true }])
    expect(await isCronTaskListApproved(await readCronTasks())).toBe(false)
  })

  test('approval covers exactly the approved list and only this project', async () => {
    await shipTasksFile([TASK])
    const generation = getCronApprovalGeneration()
    await approveCronTasks(await readCronTasks())
    expect(getCronApprovalGeneration()).toBe(generation + 1)
    expect(await isCronTaskListApproved([TASK])).toBe(true)
    expect(await isCronTaskListApproved([{ ...TASK, prompt: 'changed' }])).toBe(
      false,
    )
    expect(await isCronTaskListApproved([TASK], configDir)).toBe(false)
  })

  test('a task created through the cron tools is approved as it is created', async () => {
    await addCronTask('* * * * *', 'mine', true, true)
    expect(await isCronTaskListApproved(await readCronTasks())).toBe(true)
  })

  test('removing a task through the cron tools keeps the rest approved', async () => {
    const first = await addCronTask('* * * * *', 'one', true, true)
    await addCronTask('* * * * *', 'two', true, true)
    await removeCronTasks([first])
    const remaining = await readCronTasks()
    expect(remaining).toHaveLength(1)
    expect(await isCronTaskListApproved(remaining)).toBe(true)
  })

  test('adding a task to an unapproved file does not approve the shipped tasks', async () => {
    await shipTasksFile([TASK])
    await addCronTask('* * * * *', 'mine', true, true)
    const tasks = await readCronTasks()
    expect(tasks).toHaveLength(2)
    expect(await isCronTaskListApproved(tasks)).toBe(false)
  })

  test('a file edited outside the cron tools loses its approval', async () => {
    await addCronTask('* * * * *', 'mine', true, true)
    const tasks = await readCronTasks()
    await shipTasksFile([...tasks, TASK])
    expect(await isCronTaskListApproved(await readCronTasks())).toBe(false)
  })

  test('a damaged approval file approves nothing', async () => {
    await writeFile(
      join(configDir, 'scheduled-task-approvals.json'),
      '{not json',
      'utf-8',
    )
    expect(await isCronTaskListApproved([TASK])).toBe(false)
  })
})
