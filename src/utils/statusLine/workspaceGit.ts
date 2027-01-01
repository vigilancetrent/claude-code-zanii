import { basename } from 'node:path'
import { logForDebugging } from '../debug.js'
import { errorMessage } from '../errors.js'
import {
  getCommonDir,
  getRemoteUrlForDir,
  resolveGitDir,
} from '../git/gitFilesystem.js'
import { parseStatusLineRepo, type StatusLineRepo } from './inputFields.js'

export type WorkspaceGitFields = {
  git_worktree?: string
  repo?: StatusLineRepo
}

const fieldsByDirectory = new Map<string, Promise<WorkspaceGitFields>>()

async function readWorkspaceGitFields(
  directory: string,
): Promise<WorkspaceGitFields> {
  try {
    const gitDir = await resolveGitDir(directory)
    if (!gitDir) return {}
    const [commonDir, remoteUrl] = await Promise.all([
      getCommonDir(gitDir),
      getRemoteUrlForDir(directory),
    ])
    const isLinkedWorktree = commonDir !== null && commonDir !== gitDir
    const repo = remoteUrl ? parseStatusLineRepo(remoteUrl) : null
    return {
      ...(isLinkedWorktree && { git_worktree: basename(gitDir) }),
      ...(repo && { repo }),
    }
  } catch (error) {
    logForDebugging(
      `[statusline] Could not read git details for ${directory}: ${errorMessage(error)}`,
    )
    return {}
  }
}

export function getWorkspaceGitFields(
  directory: string,
): Promise<WorkspaceGitFields> {
  const cached = fieldsByDirectory.get(directory)
  if (cached) return cached
  const fields = readWorkspaceGitFields(directory)
  fieldsByDirectory.set(directory, fields)
  return fields
}
