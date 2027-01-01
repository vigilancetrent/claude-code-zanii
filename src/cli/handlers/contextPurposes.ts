const NO_NOTE = 'No note yet. Add one in src/cli/handlers/contextPurposes.ts.'

const SECTION_PURPOSES: Array<[namePrefix: string, purpose: string]> = [
  [
    'You are an interactive agent',
    'Says what the agent is, plus the security and URL rules.',
  ],
  [
    'You are Claude Code Zanii',
    'The whole lean prompt: identity, how to work, what needs a yes first, how to answer.',
  ],
  [
    'System',
    'How output, permissions, reminders, hooks and compaction work, and how loaded and deferred tools are called.',
  ],
  [
    'Doing tasks',
    'Habits for coding work: read first, keep changes small, verify, report honestly.',
  ],
  [
    'Executing actions with care',
    'Which actions need the user to confirm first.',
  ],
  [
    'Using your tools',
    'Rules that span several tools: dedicated tools before the shell, search before saying unknown, keep a task list.',
  ],
  ['Communication style', 'How to write updates and the final answer.'],
  [
    'Corrections',
    'When to correct itself, how to deliver the asked scope, and when stopping is allowed.',
  ],
  [
    '__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__',
    'Marker between the shared cached part and the part that differs per session.',
  ],
  [
    'Session-specific guidance',
    'Guidance that depends on the tools of this session, such as sub-agents and skills.',
  ],
  ['auto memory', 'How to read and write notes that last across sessions.'],
  ['Memory', 'Notes saved in earlier sessions.'],
  ['Environment', 'Working folder, platform, date and model name.'],
  [
    'When working with tool results',
    'Reminder to note important facts from tool results, because old results are cleared.',
  ],
  ['Language', 'The language the user chose for replies.'],
  ['Output Style', 'The output style the user chose.'],
  ['Focus mode', 'Tells the model the user sees only the final message.'],
  ['Scratchpad', 'Where temporary files go.'],
]

const TOOL_PURPOSES: Record<string, string> = {
  Bash: 'Run a shell command.',
  PowerShell: 'Run a PowerShell command on Windows.',
  Read: 'Read a file, image, PDF or notebook.',
  Edit: 'Replace exact text in a file.',
  MultiEdit: 'Make several replacements in one file in one call.',
  Write: 'Create a file or replace its whole content.',
  NotebookEdit: 'Change a cell of a Jupyter notebook.',
  Glob: 'Find files by name pattern.',
  Grep: 'Search file contents.',
  Agent: 'Hand a task to a sub-agent.',
  SendMessage: 'Send a message to another agent.',
  AskUserQuestion: 'Ask the user a question with answer options.',
  TodoWrite: 'Keep the task list for the session.',
  TaskCreate: 'Add a task to the task list.',
  TaskUpdate: 'Change a task or its status.',
  TaskList: 'List the tasks.',
  TaskGet: 'Read one task.',
  TaskOutput: 'Read the output of a background task.',
  TaskStop: 'Stop a background task.',
  EnterPlanMode: 'Switch to planning before a larger change.',
  ExitPlanMode: 'Show the plan and ask the user to approve it.',
  VerifyPlanExecution: 'Check the work against the approved plan.',
  WebFetch: 'Read a web page.',
  WebSearch: 'Search the web.',
  LSP: 'Ask a language server about code.',
  Skill: 'Load the instructions of a skill.',
  Workflow: 'Run a workflow script.',
  Sleep: 'Wait for a set time.',
  SearchExtraTools: 'Find a deferred tool by name or keyword.',
  ExecuteExtraTool: 'Run a deferred tool that a search found.',
  StructuredOutput: 'Return the final answer in a required format.',
}

export function sectionPurpose(sectionName: string): string {
  const match = SECTION_PURPOSES.find(([namePrefix]) =>
    sectionName.startsWith(namePrefix),
  )
  return match ? match[1] : NO_NOTE
}

export function toolPurpose(toolName: string): string {
  if (toolName.startsWith('mcp__')) return 'Tool from a connected MCP server.'
  return TOOL_PURPOSES[toolName] ?? NO_NOTE
}
