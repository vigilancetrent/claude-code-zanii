// Manual /dream skill — runs the memory consolidation prompt interactively.
// Extracted from the KAIROS feature gate so it's available unconditionally
// whenever auto-memory is enabled.

import { getAutoMemPath, isAutoMemoryEnabled } from '../../memdir/paths.js'
import { buildConsolidationPrompt } from '../../services/autoDream/consolidationPrompt.js'
import { recordConsolidation } from '../../services/autoDream/consolidationLock.js'
import { getOriginalCwd } from '../../bootstrap/state.js'
import { getProjectDir } from '../../utils/sessionStorage.js'
import { registerBundledSkill } from '../bundledSkills.js'
import {
  backupMemoryDir,
  type MemoryRestore,
  restoreNewestMemoryBackup,
} from '../../services/autoDream/memoryBackup.js'
import { errorMessage } from '../../utils/errors.js'
import { recordHarnessEvent } from '../../utils/harnessEvents.js'

const DREAM_PROMPT_PREFIX = `# Dream: Memory Consolidation (manual run)

You are performing a manual dream — a reflective pass over your memory files. Unlike the automatic background dream, this run has full tool permissions and the user is watching. Synthesize what you've learned recently into durable, well-organized memories so that future sessions can orient quickly.

`

const DREAM_UNDO_WORDS: ReadonlySet<string> = new Set(['undo', 'restore'])

export function isDreamUndoRequest(args: string | undefined): boolean {
  return DREAM_UNDO_WORDS.has((args ?? '').trim().toLowerCase())
}

export function describeRestore(restore: MemoryRestore | null): string {
  if (!restore) {
    return 'There is no memory backup to restore. Nothing was changed. Tell the user this and stop.'
  }
  const kept = restore.previousStateKeptAt
    ? ` The memory folder as it was before the restore is kept at ${restore.previousStateKeptAt}.`
    : ''
  return `The memory folder was restored from the newest backup, ${restore.restoredFrom}.${kept} Tell the user exactly this and stop. Do not change any file.`
}

async function undoLastDream(memoryRoot: string): Promise<string> {
  try {
    return describeRestore(await restoreNewestMemoryBackup(memoryRoot))
  } catch (error) {
    return `The memory backup could not be restored (${errorMessage(error)}). The memory folder was left as it was. Tell the user this and stop.`
  }
}

export function registerDreamSkill(): void {
  registerBundledSkill({
    name: 'dream',
    description:
      'Manually trigger memory consolidation — review, organize, and prune your auto-memory files. `/dream undo` restores the memory folder from the newest backup.',
    whenToUse:
      'Use when the user says /dream or wants to manually consolidate memories, organize memory files, or clean up stale entries.',
    userInvocable: true,
    isEnabled: () => isAutoMemoryEnabled(),
    async getPromptForCommand(args) {
      const memoryRoot = getAutoMemPath()
      if (isDreamUndoRequest(args)) {
        return [{ type: 'text', text: await undoLastDream(memoryRoot) }]
      }
      const transcriptDir = getProjectDir(getOriginalCwd())

      try {
        await backupMemoryDir(memoryRoot)
      } catch (error) {
        recordHarnessEvent('dream_backup_failed', errorMessage(error))
        return [
          {
            type: 'text',
            text: `The memory folder could not be backed up (${errorMessage(error)}), so the dream did not run and no memory file was changed. Tell the user this and stop.`,
          },
        ]
      }

      // Stamp the consolidation lock optimistically (same as the KAIROS path).
      await recordConsolidation()

      const basePrompt = buildConsolidationPrompt(memoryRoot, transcriptDir, '')
      let prompt = DREAM_PROMPT_PREFIX + basePrompt

      if (args) {
        prompt += `\n\n## Additional context from user\n\n${args}`
      }

      return [{ type: 'text', text: prompt }]
    },
  })
}
