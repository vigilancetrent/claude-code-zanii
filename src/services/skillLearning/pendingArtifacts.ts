import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { clearSkillIndexCache } from '../skillSearch/localSearch.js'
import { getSkillLearningRoot } from './observationStore.js'
import type { LearnedArtifactKind } from './skillLifecycle.js'

export type PendingArtifactStatus = 'pending' | 'rejected'

export type PendingArtifact = {
  id: string
  kind: LearnedArtifactKind
  name: string
  description: string
  content: string
  targetFile: string
  reason?: string
  status: PendingArtifactStatus
  createdAt: string
}

export type PendingArtifactInput = Pick<
  PendingArtifact,
  'kind' | 'name' | 'description' | 'content' | 'targetFile' | 'reason'
>

export type ApprovalResult =
  | { ok: true; activePath: string }
  | { ok: false; error: string }

const PENDING_FOLDER = 'pending'
const PREVIEW_MAX_CHARS = 240
const LEARNED_TARGET_PATTERN =
  /[\\/](skills|commands|agents)[\\/][^\\/]+(\.md|[\\/]SKILL\.md)$/

export function getPendingArtifactsDir(rootDir?: string): string {
  return join(getSkillLearningRoot({ rootDir }), PENDING_FOLDER)
}

export function learnedArtifactFile(
  kind: LearnedArtifactKind,
  name: string,
  outputPath: string,
): string {
  return kind === 'skill'
    ? join(outputPath, 'SKILL.md')
    : join(outputPath, `${name}.md`)
}

export async function queuePendingArtifact(
  input: PendingArtifactInput,
  rootDir?: string,
): Promise<PendingArtifact | null> {
  if (existsSync(input.targetFile)) return null
  const id = `${input.kind}-${input.name}`
  const recordPath = recordFile(id, rootDir)
  if (existsSync(recordPath)) return null
  const artifact: PendingArtifact = {
    ...input,
    id,
    status: 'pending',
    createdAt: new Date().toISOString(),
  }
  await writeRecord(recordPath, artifact)
  return artifact
}

export async function listPendingArtifacts(
  rootDir?: string,
): Promise<PendingArtifact[]> {
  const all = await readAllRecords(rootDir)
  return all
    .filter(artifact => artifact.status === 'pending')
    .sort((a, b) => a.id.localeCompare(b.id))
}

export async function approvePendingArtifact(
  id: string,
  rootDir?: string,
): Promise<ApprovalResult> {
  const artifact = await findPending(id, rootDir)
  if (!artifact) return { ok: false, error: `No pending item named ${id}.` }
  if (!LEARNED_TARGET_PATTERN.test(artifact.targetFile)) {
    return {
      ok: false,
      error: `${artifact.targetFile} is not a skill, command or agent file. Reject ${id}.`,
    }
  }
  if (existsSync(artifact.targetFile)) {
    return {
      ok: false,
      error: `${artifact.targetFile} already exists. Remove it first, or reject ${id}.`,
    }
  }
  await mkdir(dirname(artifact.targetFile), { recursive: true })
  await writeFile(artifact.targetFile, artifact.content, 'utf8')
  await unlink(recordFile(artifact.id, rootDir))
  await clearLoadedSkillCaches()
  return { ok: true, activePath: artifact.targetFile }
}

export async function rejectPendingArtifact(
  id: string,
  rootDir?: string,
): Promise<boolean> {
  const artifact = await findPending(id, rootDir)
  if (!artifact) return false
  await writeRecord(recordFile(artifact.id, rootDir), {
    ...artifact,
    status: 'rejected',
  })
  return true
}

export function formatPendingArtifacts(artifacts: PendingArtifact[]): string {
  if (artifacts.length === 0) return 'Nothing is waiting for review.'
  const blocks = artifacts.map(artifact =>
    [
      `${artifact.id}  (${artifact.kind})`,
      `  ${artifact.description}`,
      `  Would be written to: ${artifact.targetFile}`,
      ...(artifact.reason ? [`  Note: ${artifact.reason}`] : []),
      `  Preview: ${previewOf(artifact.content)}`,
    ].join('\n'),
  )
  return [
    `${artifacts.length} learned item(s) waiting for review. None is active yet.`,
    '',
    blocks.join('\n\n'),
    '',
    'Approve one:  /skill-learning review approve <id>',
    'Reject one:   /skill-learning review reject <id>',
  ].join('\n')
}

function previewOf(content: string): string {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  const flat = body.replace(/\s+/g, ' ').trim()
  return flat.length > PREVIEW_MAX_CHARS
    ? `${flat.slice(0, PREVIEW_MAX_CHARS)}...`
    : flat
}

function recordFile(id: string, rootDir?: string): string {
  return join(getPendingArtifactsDir(rootDir), `${id}.json`)
}

async function writeRecord(
  recordPath: string,
  artifact: PendingArtifact,
): Promise<void> {
  await mkdir(dirname(recordPath), { recursive: true })
  await writeFile(recordPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8')
}

async function findPending(
  id: string,
  rootDir?: string,
): Promise<PendingArtifact | undefined> {
  const pending = await listPendingArtifacts(rootDir)
  return pending.find(artifact => artifact.id === id)
}

async function readAllRecords(rootDir?: string): Promise<PendingArtifact[]> {
  const directory = getPendingArtifactsDir(rootDir)
  if (!existsSync(directory)) return []
  const names = await readdir(directory)
  const records: PendingArtifact[] = []
  for (const name of names.filter(entry => entry.endsWith('.json'))) {
    const record = await readRecord(join(directory, name))
    if (record) records.push(record)
  }
  return records
}

async function readRecord(path: string): Promise<PendingArtifact | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8')) as PendingArtifact
    const complete =
      typeof parsed.id === 'string' &&
      typeof parsed.content === 'string' &&
      typeof parsed.targetFile === 'string'
    return complete ? parsed : undefined
  } catch (error) {
    process.stderr.write(
      `[skill-learning] unreadable pending item ${path}: ${error}\n`,
    )
    return undefined
  }
}

async function clearLoadedSkillCaches(): Promise<void> {
  clearSkillIndexCache()
  try {
    const { clearCommandsCache } = await import('../../commands.js')
    clearCommandsCache()
  } catch (error) {
    process.stderr.write(
      `[skill-learning] command cache not cleared: ${error}\n`,
    )
  }
}
