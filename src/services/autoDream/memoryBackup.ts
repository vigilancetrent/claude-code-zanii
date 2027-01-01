import { cp, readdir, rename, rm } from 'fs/promises'
import { basename, dirname, join } from 'path'

export const MAX_MEMORY_BACKUPS = 5

const BACKUP_INFIX = '.backup-'
const REPLACED_SUFFIX = '.before-restore'
const PARTIAL_SUFFIX = '.partial'

function withoutTrailingSeparator(memoryDir: string): string {
  return memoryDir.replace(/[/\\]+$/, '')
}

function backupPrefix(memoryDir: string): string {
  return `${basename(withoutTrailingSeparator(memoryDir))}${BACKUP_INFIX}`
}

function backupParent(memoryDir: string): string {
  return dirname(withoutTrailingSeparator(memoryDir))
}

export function backupFolderName(memoryDir: string, at: Date): string {
  const stamp = at.toISOString().replace(/[-:.]/g, '')
  return `${backupPrefix(memoryDir)}${stamp}`
}

export function isBackupFolderName(memoryDir: string, name: string): boolean {
  const prefix = backupPrefix(memoryDir)
  return (
    name.startsWith(prefix) && /^\d{8}T\d{9}Z$/.test(name.slice(prefix.length))
  )
}

export function newestBackupName(names: readonly string[]): string | undefined {
  return [...names].sort().at(-1)
}

export function backupsToPrune(
  names: readonly string[],
  keep: number = MAX_MEMORY_BACKUPS,
): string[] {
  const oldestFirst = [...names].sort()
  return oldestFirst.slice(0, Math.max(0, oldestFirst.length - keep))
}

export async function listMemoryBackups(memoryDir: string): Promise<string[]> {
  const names = await readdir(backupParent(memoryDir)).catch(() => [])
  return names.filter(name => isBackupFolderName(memoryDir, name)).sort()
}

async function hasFiles(folder: string): Promise<boolean> {
  const names = await readdir(folder).catch(() => [])
  return names.length > 0
}

export async function backupMemoryDir(
  memoryDir: string,
  at: Date = new Date(),
): Promise<string | null> {
  if (!(await hasFiles(memoryDir))) return null
  const parent = backupParent(memoryDir)
  const target = join(parent, backupFolderName(memoryDir, at))
  const partial = `${target}${PARTIAL_SUFFIX}`
  await rm(partial, { recursive: true, force: true })
  await cp(withoutTrailingSeparator(memoryDir), partial, { recursive: true })
  await rename(partial, target)
  for (const name of backupsToPrune(await listMemoryBackups(memoryDir))) {
    await rm(join(parent, name), { recursive: true, force: true })
  }
  return target
}

export type MemoryRestore = {
  restoredFrom: string
  previousStateKeptAt: string | null
}

export async function restoreNewestMemoryBackup(
  memoryDir: string,
): Promise<MemoryRestore | null> {
  const newest = newestBackupName(await listMemoryBackups(memoryDir))
  if (!newest) return null
  const current = withoutTrailingSeparator(memoryDir)
  const restoredFrom = join(backupParent(memoryDir), newest)
  const incoming = `${current}${PARTIAL_SUFFIX}`
  const previousStateKeptAt = `${current}${REPLACED_SUFFIX}`
  await rm(incoming, { recursive: true, force: true })
  await cp(restoredFrom, incoming, { recursive: true })
  await rm(previousStateKeptAt, { recursive: true, force: true })
  const hadCurrent = await rename(current, previousStateKeptAt).then(
    () => true,
    async (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false
      await rm(incoming, { recursive: true, force: true })
      throw error
    },
  )
  try {
    await rename(incoming, current)
  } catch (error) {
    if (hadCurrent) await rename(previousStateKeptAt, current)
    await rm(incoming, { recursive: true, force: true })
    throw error
  }
  return {
    restoredFrom,
    previousStateKeptAt: hadCurrent ? previousStateKeptAt : null,
  }
}
