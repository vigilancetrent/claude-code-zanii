import {
  FILE_NOT_READ_ERROR,
  FILE_UNEXPECTEDLY_MODIFIED_ERROR,
} from '@claude-code-best/builtin-tools/tools/FileEditTool/constants.js'
import { recordHarnessEvent } from '../../utils/harnessEvents.js'

export type EditFailureCause =
  | 'not_found'
  | 'not_unique'
  | 'not_read'
  | 'changed_since_read'
  | 'other'

const TOOLS_THAT_EDIT_TEXT = new Set(['Edit', 'MultiEdit', 'Write'])
const TEXT_NOT_FOUND = /String to replace not found|old_string was not found/
const TEXT_NOT_UNIQUE =
  /Found \d+ matches of the string to replace|old_string appears \d+ times/
const CHANGED_SINCE_READ = /File has been modified since read/

export function editFailureCause(message: string): EditFailureCause {
  if (message.includes(FILE_NOT_READ_ERROR)) return 'not_read'
  if (
    message.includes(FILE_UNEXPECTEDLY_MODIFIED_ERROR) ||
    CHANGED_SINCE_READ.test(message)
  )
    return 'changed_since_read'
  if (TEXT_NOT_FOUND.test(message)) return 'not_found'
  if (TEXT_NOT_UNIQUE.test(message)) return 'not_unique'
  return 'other'
}

export function editFailureDetail(
  toolName: string,
  message: string,
  model: string | undefined,
): string | undefined {
  if (!TOOLS_THAT_EDIT_TEXT.has(toolName)) return undefined
  return `${toolName} ${editFailureCause(message)} model=${model ?? 'unknown'}`
}

export function recordEditFailure(
  toolName: string,
  message: string,
  model: string | undefined,
): void {
  const detail = editFailureDetail(toolName, message, model)
  if (detail) recordHarnessEvent('edit_failed', detail)
}
