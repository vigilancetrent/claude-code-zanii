import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runProcess } from './processes'
import { checkSource, type EvalTask, PASS_EXIT_CODE } from './tasks'

const CHECK_FILE = 'hidden-check.ts'
const CHECK_TIMEOUT_MS = 60_000
const MAX_REASON_CHARS = 200

export type CheckResult = { passed: boolean; reason: string }

export async function writeFiles(
  folder: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    await writeFile(join(folder, name), text)
  }
}

export async function createFolder(task: EvalTask): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), `ccz-eval-${task.id}-`))
  await writeFiles(folder, task.files)
  return folder
}

export async function removeFolder(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(
    error => console.error(`could not remove ${folder}: ${error}`),
  )
}

export async function runHiddenCheck(
  task: EvalTask,
  folder: string,
): Promise<CheckResult> {
  await writeFile(join(folder, CHECK_FILE), checkSource(task))
  const check = await runProcess(task.runtime ?? 'bun', [CHECK_FILE], {
    cwd: folder,
    timeoutMs: CHECK_TIMEOUT_MS,
  })
  if (check.code === PASS_EXIT_CODE) return { passed: true, reason: '' }
  if (check.timedOut)
    return {
      passed: false,
      reason: `the check did not end in ${CHECK_TIMEOUT_MS / 1000}s`,
    }
  const line = check.stderr.split('\n').find(text => /error/i.test(text))
  return {
    passed: false,
    reason: (
      check.spawnError ||
      line?.trim() ||
      `the check ended early with code ${check.code}`
    ).slice(0, MAX_REASON_CHARS),
  }
}
