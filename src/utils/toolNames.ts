import { findToolByName, type Tools } from '../Tool.js'

const NAMES_FROM_OTHER_TOOLS: Record<string, string> = {
  bash_command: 'Bash',
  create_file: 'Write',
  edit_file: 'Edit',
  execute_command: 'Bash',
  file_edit: 'Edit',
  file_read: 'Read',
  file_write: 'Write',
  find_files: 'Glob',
  grep_search: 'Grep',
  open_file: 'Read',
  read_file: 'Read',
  replace_in_file: 'Edit',
  run_command: 'Bash',
  run_shell_command: 'Bash',
  run_terminal_cmd: 'Bash',
  search_files: 'Grep',
  shell: 'Bash',
  str_replace: 'Edit',
  terminal: 'Bash',
  view_file: 'Read',
  write_file: 'Write',
  write_to_file: 'Write',
}
const PARAMETERS_FROM_OTHER_TOOLS: Record<string, Record<string, string>> = {
  Bash: { cmd: 'command' },
  Read: { path: 'file_path', filePath: 'file_path', filename: 'file_path' },
  Write: {
    path: 'file_path',
    filePath: 'file_path',
    filename: 'file_path',
    contents: 'content',
  },
  Edit: {
    path: 'file_path',
    filePath: 'file_path',
    oldString: 'old_string',
    newString: 'new_string',
    old_str: 'old_string',
    new_str: 'new_string',
    replaceAll: 'replace_all',
  },
}
const MAX_SUGGESTIONS = 5

export function resolveToolName(tools: Tools, name: string): string {
  if (findToolByName(tools, name)) return name
  const lower = name.toLowerCase()
  const sameName = tools.filter(tool => tool.name.toLowerCase() === lower)
  if (sameName.length === 1) return sameName[0]!.name
  const known = NAMES_FROM_OTHER_TOOLS[lower]
  return known && findToolByName(tools, known) ? known : name
}

export function renameToolParameters(
  toolName: string,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const names = PARAMETERS_FROM_OTHER_TOOLS[toolName]
  if (!names || !Object.keys(input).some(key => Object.hasOwn(names, key)))
    return input
  const renamed: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    const target = Object.hasOwn(names, key) ? names[key]! : key
    if (target !== key && Object.hasOwn(input, target)) return input
    renamed[target] = value
  }
  return renamed
}

export function suggestToolNames(tools: Tools, name: string): string {
  const words = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w.length > 2)
  const close = tools
    .map(tool => tool.name)
    .filter(tool => words.some(word => tool.toLowerCase().includes(word)))
  const listed = close.length
    ? close
    : ['Read', 'Edit', 'Write', 'Bash', 'Grep'].filter(tool =>
        findToolByName(tools, tool),
      )
  return listed.length
    ? ` Tools you can use include: ${listed.slice(0, MAX_SUGGESTIONS).join(', ')}.`
    : ''
}
