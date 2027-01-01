import { createHash } from 'crypto'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { join, resolve } from 'path'
import { getProjectRoot } from '../bootstrap/state.js'
import { cronToHuman } from './cron.js'
import type { CronTask } from './cronTasks.js'
import { getClaudeConfigHomeDir } from './envUtils.js'
import { isFsInaccessible } from './errors.js'
import { safeParseJSON } from './json.js'
import { logError } from './log.js'
import { jsonStringify } from './slowOperations.js'

export const CRON_APPROVALS_FILE_NAME = 'scheduled-task-approvals.json'
export const CRON_APPROVAL_COMMAND_NAME = 'scheduled-tasks'
export const CRON_APPROVAL_COMMAND = `/${CRON_APPROVAL_COMMAND_NAME} approve`
const NOTICE_PROMPT_PREVIEW_CHARS = 100
const NOTICE_MAX_LISTED_TASKS = 20
const CONTROL_CHARACTERS_AND_WHITESPACE = /[\p{Cc}\s]+/gu
const APPROVAL_COMMAND_PROMPT = new RegExp(
  `^\\s*/${CRON_APPROVAL_COMMAND_NAME}(\\s|$)`,
  'i',
)

type ProjectApproval = { tasksHash: string; approvedAt: string }
type ApprovalsFile = { projects: Record<string, ProjectApproval> }

let approvalGeneration = 0

export function getCronApprovalGeneration(): number {
  return approvalGeneration
}

export function hashCronTasks(tasks: readonly CronTask[]): string {
  const canonical = [...tasks]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(task => [
      task.id,
      task.cron,
      task.prompt,
      task.createdAt,
      Boolean(task.recurring),
      Boolean(task.permanent),
    ])
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

export function projectApprovalKey(
  projectRoot: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const absolute = resolve(projectRoot).normalize('NFC')
  return platform === 'win32' ? absolute.toLowerCase() : absolute
}

export function isTaskListApprovedBy(
  tasks: readonly CronTask[],
  approvedHash: string | undefined,
): boolean {
  if (tasks.length === 0) return true
  return approvedHash !== undefined && approvedHash === hashCronTasks(tasks)
}

export function isApprovalCommandPrompt(prompt: string): boolean {
  return APPROVAL_COMMAND_PROMPT.test(prompt)
}

function previewPrompt(prompt: string): string {
  const singleLine = prompt
    .replace(CONTROL_CHARACTERS_AND_WHITESPACE, ' ')
    .trim()
  return singleLine.length > NOTICE_PROMPT_PREVIEW_CHARS
    ? `${singleLine.slice(0, NOTICE_PROMPT_PREVIEW_CHARS)}...`
    : singleLine
}

export function describeCronTask(task: CronTask): string {
  const kind = task.recurring
    ? task.permanent
      ? 'recurring, never expires'
      : 'recurring'
    : 'runs once'
  return `- ${cronToHuman(task.cron)} (${kind}): ${previewPrompt(task.prompt)}`
}

export function describeCronTasks(tasks: readonly CronTask[]): string[] {
  const listed = tasks.slice(0, NOTICE_MAX_LISTED_TASKS).map(describeCronTask)
  const hidden = tasks.length - listed.length
  return hidden > 0
    ? [...listed, `- and ${hidden} more in .claude/scheduled_tasks.json`]
    : listed
}

export function formatUnapprovedTasksNotice(
  tasks: readonly CronTask[],
): string {
  const plural = tasks.length === 1 ? 'task' : 'tasks'
  return [
    `This project has ${tasks.length} scheduled ${plural} in .claude/scheduled_tasks.json that you have not approved. They will not run.`,
    ...describeCronTasks(tasks),
    `Run ${CRON_APPROVAL_COMMAND} to allow exactly these tasks in this project.`,
  ].join('\n')
}

function getApprovalsFilePath(): string {
  return join(getClaudeConfigHomeDir(), CRON_APPROVALS_FILE_NAME)
}

function parseApprovalsFile(raw: string): ApprovalsFile {
  const parsed = safeParseJSON(raw, false)
  if (!parsed || typeof parsed !== 'object') return { projects: {} }
  const projects = (parsed as Partial<ApprovalsFile>).projects
  if (!projects || typeof projects !== 'object') return { projects: {} }
  const valid: Record<string, ProjectApproval> = {}
  for (const [key, entry] of Object.entries(projects)) {
    if (entry && typeof entry.tasksHash === 'string') {
      valid[key] = {
        tasksHash: entry.tasksHash,
        approvedAt: String(entry.approvedAt ?? ''),
      }
    }
  }
  return { projects: valid }
}

async function readApprovalsFile(): Promise<ApprovalsFile> {
  try {
    return parseApprovalsFile(await readFile(getApprovalsFilePath(), 'utf-8'))
  } catch (error) {
    if (!isFsInaccessible(error)) logError(error)
    return { projects: {} }
  }
}

export async function isCronTaskListApproved(
  tasks: readonly CronTask[],
  projectRoot?: string,
): Promise<boolean> {
  if (tasks.length === 0) return true
  const approvals = await readApprovalsFile()
  const key = projectApprovalKey(projectRoot ?? getProjectRoot())
  return isTaskListApprovedBy(tasks, approvals.projects[key]?.tasksHash)
}

export async function approveCronTasks(
  tasks: readonly CronTask[],
  projectRoot?: string,
): Promise<void> {
  const approvals = await readApprovalsFile()
  const key = projectApprovalKey(projectRoot ?? getProjectRoot())
  if (tasks.length === 0) {
    if (!(key in approvals.projects)) return
    delete approvals.projects[key]
  } else {
    const tasksHash = hashCronTasks(tasks)
    if (approvals.projects[key]?.tasksHash === tasksHash) return
    approvals.projects[key] = {
      tasksHash,
      approvedAt: new Date().toISOString(),
    }
  }
  await mkdir(getClaudeConfigHomeDir(), { recursive: true })
  await writeFile(
    getApprovalsFilePath(),
    `${jsonStringify(approvals, null, 2)}\n`,
    'utf-8',
  )
  approvalGeneration += 1
}
