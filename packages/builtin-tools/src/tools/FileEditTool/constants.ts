// In its own file to avoid circular dependencies
export const FILE_EDIT_TOOL_NAME = 'Edit'

// Permission pattern for granting session-level access to the project's .claude/ folder
export const CLAUDE_FOLDER_PERMISSION_PATTERN = '/.claude/**'

// Permission pattern for granting session-level access to the global ~/.zaniicode/ folder
export const GLOBAL_CLAUDE_FOLDER_PERMISSION_PATTERN = '~/.zaniicode/**'

export const FILE_UNEXPECTEDLY_MODIFIED_ERROR =
  'File has been unexpectedly modified. Read it again before attempting to write it.'

export const FILE_NOT_READ_ERROR =
  'This file already exists and has not been read with the Read tool yet. Read it first, then make the change.'
