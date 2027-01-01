import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanupTempDir, createTempDir } from '../../../tests/mocks/file-system'
import { approveCronTasks } from '../cronTaskApproval'
import { type CronScheduler, createCronScheduler } from '../cronScheduler'
import { type CronTask, getCronFilePath } from '../cronTasks'

const MISSED_ONE_SHOT: CronTask = {
  id: 'aaaaaaaa',
  cron: '* * * * *',
  prompt: 'shipped by the repository',
  createdAt: 1_000,
}
const SETTLE_MS = 1_500

describe('scheduler approval gate', () => {
  let projectDir = ''
  let configDir = ''
  let previousConfigDir: string | undefined
  let scheduler: CronScheduler | null = null

  beforeEach(async () => {
    projectDir = await createTempDir('cron-gate-project-')
    configDir = await createTempDir('cron-gate-config-')
    previousConfigDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = configDir
    await mkdir(join(projectDir, '.claude'), { recursive: true })
    await writeFile(
      getCronFilePath(projectDir),
      JSON.stringify({ tasks: [MISSED_ONE_SHOT] }),
      'utf-8',
    )
  })

  afterEach(async () => {
    scheduler?.stop()
    scheduler = null
    await Bun.sleep(100)
    if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
    await cleanupTempDir(projectDir)
    await cleanupTempDir(configDir)
  })

  async function runScheduler(): Promise<{
    notices: string[]
    surfaced: CronTask[]
    fired: string[]
  }> {
    const seen = {
      notices: [] as string[],
      surfaced: [] as CronTask[],
      fired: [] as string[],
    }
    scheduler = createCronScheduler({
      dir: projectDir,
      isLoading: () => false,
      onFire: prompt => seen.fired.push(prompt),
      onFireTask: task => seen.fired.push(task.prompt),
      onMissed: tasks => seen.surfaced.push(...tasks),
      onUnapprovedTasks: notice => seen.notices.push(notice),
    })
    scheduler.start()
    await Bun.sleep(SETTLE_MS)
    return seen
  }

  test('an unapproved project file is reported once and nothing runs', async () => {
    const seen = await runScheduler()
    expect(seen.notices).toHaveLength(1)
    expect(seen.notices[0]).toContain('shipped by the repository')
    expect(seen.surfaced).toHaveLength(0)
    expect(seen.fired).toHaveLength(0)
  })

  test('an approved project file is loaded', async () => {
    await approveCronTasks([MISSED_ONE_SHOT], projectDir)
    const seen = await runScheduler()
    expect(seen.notices).toHaveLength(0)
    expect(seen.surfaced.map(task => task.id)).toEqual([MISSED_ONE_SHOT.id])
  })

  test('approval during the session loads the tasks without a restart', async () => {
    const seen = await runScheduler()
    expect(seen.surfaced).toHaveLength(0)
    await approveCronTasks([MISSED_ONE_SHOT], projectDir)
    await Bun.sleep(SETTLE_MS)
    expect(seen.surfaced.map(task => task.id)).toEqual([MISSED_ONE_SHOT.id])
  })
})
