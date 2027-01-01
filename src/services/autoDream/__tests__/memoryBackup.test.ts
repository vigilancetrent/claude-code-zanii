import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, join, sep } from 'path'
import {
  backupFolderName,
  backupMemoryDir,
  backupsToPrune,
  isBackupFolderName,
  listMemoryBackups,
  MAX_MEMORY_BACKUPS,
  newestBackupName,
  restoreNewestMemoryBackup,
} from '../memoryBackup'

const MEMORY_DIR = join('home', 'project', 'memory')

describe('backupFolderName', () => {
  test('names the backup after the memory folder and the time', () => {
    const name = backupFolderName(
      MEMORY_DIR + sep,
      new Date('2027-01-02T03:04:05.678Z'),
    )
    expect(name).toBe('memory.backup-20270102T030405678Z')
    expect(isBackupFolderName(MEMORY_DIR, name)).toBe(true)
  })

  test('does not treat other folders as backups', () => {
    expect(isBackupFolderName(MEMORY_DIR, 'memory')).toBe(false)
    expect(isBackupFolderName(MEMORY_DIR, 'memory.before-restore')).toBe(false)
    expect(
      isBackupFolderName(
        MEMORY_DIR,
        'memory.backup-20270102T030405678Z.partial',
      ),
    ).toBe(false)
  })
})

describe('backupsToPrune and newestBackupName', () => {
  const names = [3, 1, 7, 5, 2, 6, 4].map(day =>
    backupFolderName(MEMORY_DIR, new Date(Date.UTC(2027, 0, day))),
  )

  test('keeps the newest 5 and prunes the older ones', () => {
    expect(backupsToPrune(names)).toEqual([
      backupFolderName(MEMORY_DIR, new Date(Date.UTC(2027, 0, 1))),
      backupFolderName(MEMORY_DIR, new Date(Date.UTC(2027, 0, 2))),
    ])
  })

  test('prunes nothing at or under the limit', () => {
    expect(backupsToPrune(names.slice(0, MAX_MEMORY_BACKUPS))).toEqual([])
  })

  test('the newest backup is the one with the latest time', () => {
    expect(newestBackupName(names)).toBe(
      backupFolderName(MEMORY_DIR, new Date(Date.UTC(2027, 0, 7))),
    )
    expect(newestBackupName([])).toBeUndefined()
  })
})

describe('backup and restore on disk', () => {
  let root: string
  let memoryDir: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ccz-memory-backup-'))
    memoryDir = join(root, 'memory') + sep
    await mkdir(join(memoryDir, 'nested'), { recursive: true })
    await writeFile(join(memoryDir, 'MEMORY.md'), 'index v1')
    await writeFile(join(memoryDir, 'nested', 'fact.md'), 'fact v1')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test('copies the whole memory folder next to it', async () => {
    const target = await backupMemoryDir(
      memoryDir,
      new Date(Date.UTC(2027, 0, 1)),
    )
    expect(target).not.toBeNull()
    expect(
      await readFile(join(target as string, 'nested', 'fact.md'), 'utf8'),
    ).toBe('fact v1')
    expect(await listMemoryBackups(memoryDir)).toEqual([
      basename(target as string),
    ])
  })

  test('makes no backup of a missing or empty memory folder', async () => {
    expect(await backupMemoryDir(join(root, 'absent') + sep)).toBeNull()
    await mkdir(join(root, 'empty'))
    expect(await backupMemoryDir(join(root, 'empty') + sep)).toBeNull()
  })

  test('keeps only the newest 5 backups', async () => {
    for (let day = 1; day <= 7; day++) {
      await backupMemoryDir(memoryDir, new Date(Date.UTC(2027, 0, day)))
    }
    const kept = await listMemoryBackups(memoryDir)
    expect(kept).toHaveLength(MAX_MEMORY_BACKUPS)
    expect(kept[0]).toBe(
      backupFolderName(memoryDir, new Date(Date.UTC(2027, 0, 3))),
    )
    const leftovers = (await readdir(root)).filter(name =>
      name.endsWith('.partial'),
    )
    expect(leftovers).toEqual([])
  })

  test('restore brings back the newest backup and keeps the replaced state', async () => {
    await backupMemoryDir(memoryDir, new Date(Date.UTC(2027, 0, 1)))
    await writeFile(join(memoryDir, 'MEMORY.md'), 'index v2')
    const newest = await backupMemoryDir(
      memoryDir,
      new Date(Date.UTC(2027, 0, 2)),
    )
    await writeFile(join(memoryDir, 'MEMORY.md'), 'index after dream')
    await rm(join(memoryDir, 'nested'), { recursive: true })

    const restore = await restoreNewestMemoryBackup(memoryDir)

    expect(restore?.restoredFrom).toBe(newest as string)
    expect(await readFile(join(memoryDir, 'MEMORY.md'), 'utf8')).toBe(
      'index v2',
    )
    expect(await readFile(join(memoryDir, 'nested', 'fact.md'), 'utf8')).toBe(
      'fact v1',
    )
    expect(
      await readFile(
        join(restore?.previousStateKeptAt as string, 'MEMORY.md'),
        'utf8',
      ),
    ).toBe('index after dream')
  })

  test('restore does nothing when there is no backup', async () => {
    expect(await restoreNewestMemoryBackup(memoryDir)).toBeNull()
    expect(await readFile(join(memoryDir, 'MEMORY.md'), 'utf8')).toBe(
      'index v1',
    )
  })
})
