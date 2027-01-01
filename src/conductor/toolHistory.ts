import { isAbsolute, relative, resolve } from 'path'
import { COMMAND_TOOLS, EDIT_TOOLS } from '../utils/agentEvidence.js'
import { unwrapToolCall } from './actions.js'

export type ToolCallFacts = {
  agentId: string | undefined
  name: string
  input: unknown
  output: unknown
  error: string | null
  errorDetail?: string
  wasRefused?: boolean
}

export type ToolRecord = {
  agentId: string | null
  name: string
  action: string
  editedPath: string | null
  command: string | null
  onlyReads: boolean
  ok: boolean
  didRun: boolean
  error: string | null
  backgroundId: string | null
}

export type ToolHistory = {
  add: (call: ToolCallFacts) => void
  records: () => readonly ToolRecord[]
  openTasks: () => string[]
}

type Json = Record<string, unknown>
type PlannedTask = { text: string; isDone: boolean }

const KEPT_TEXT_MAX_CHARS = 4_000
const KEPT_COMMAND_MAX_CHARS = 100_000
const WATCHING_TOOL = 'Monitor'
const WRAPPER_NOTHING_RAN = /^\{"result":null[,}]/
const READING_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'LSP',
  'TaskOutput',
  'TaskList',
  'TaskGet',
  'TaskCreate',
  'TaskUpdate',
  'TodoWrite',
  'SearchExtraTools',
  'DiscoverSkills',
  'Skill',
  'Sleep',
  'EnterPlanMode',
  'ExitPlanMode',
])
const TARGET_FIELDS = ['url', 'query', 'description', 'path', 'name', 'skill']
const BACKGROUND_TASK_ID =
  /(?:running in background|moved to the background|manually backgrounded by user) with ID: ([\w-]+)/
const FINISHED_TASK_ID = /<task_id>([\w-]+)<\/task_id>/
const FINISHED_TASK_EXIT_CODE = /<exit_code>(-?\d+)<\/exit_code>/
const CREATED_TASK = /^Task #(\S+) created successfully/
const ENDED_TASK_STATUSES = new Set(['completed', 'deleted'])

function asRecord(value: unknown): Json {
  return typeof value === 'object' && value !== null ? (value as Json) : {}
}

function textAt(source: Json, field: string): string | null {
  const value = source[field]
  return typeof value === 'string' && value !== '' ? value : null
}

function outputText(output: unknown): string {
  if (typeof output === 'string') return output
  return output === undefined ? '' : JSON.stringify(output)
}

function unwrap(call: ToolCallFacts): ToolCallFacts {
  const inner = unwrapToolCall({
    toolName: call.name,
    input: asRecord(call.input),
  })
  if (inner.toolName === call.name) return call
  const nothingRan = WRAPPER_NOTHING_RAN.test(outputText(call.output))
  return {
    ...call,
    name: inner.toolName,
    input: inner.input,
    error: call.error ?? (nothingRan ? 'the tool did not run' : null),
    wasRefused: call.wasRefused || nothingRan,
  }
}

export function projectPath(path: string, projectFolder: string): string {
  const absolutePath = isAbsolute(path) ? path : resolve(projectFolder, path)
  const fromProject = relative(projectFolder, absolutePath)
  const isInside = !fromProject.startsWith('..') && !isAbsolute(fromProject)
  return (isInside ? fromProject : path).replace(/\\/g, '/')
}

function describeTarget(input: Json): string {
  for (const field of TARGET_FIELDS) {
    const target = textAt(input, field)
    if (target) return ` ${target}`
  }
  return ''
}

function backgroundIdOf(call: ToolCallFacts): string | null {
  if (call.name === WATCHING_TOOL) return WATCHING_TOOL
  return outputText(call.output).match(BACKGROUND_TASK_ID)?.[1] ?? null
}

function toRecord(call: ToolCallFacts, projectFolder: string): ToolRecord {
  const { name, error, agentId } = call
  const input = asRecord(call.input)
  const isWatching = name === WATCHING_TOOL
  const command =
    isWatching || COMMAND_TOOLS.has(name) ? textAt(input, 'command') : null
  const path = EDIT_TOOLS.has(name)
    ? (textAt(input, 'file_path') ?? textAt(input, 'notebook_path'))
    : null
  const editedPath = path && projectPath(path, projectFolder)
  const action = command
    ? `${name}: ${command}`
    : `${name}${editedPath ? ` ${editedPath}` : describeTarget(input)}`
  const detail = error === null ? null : (call.errorDetail ?? error)
  return {
    agentId: agentId ?? null,
    name,
    action: action.slice(0, KEPT_TEXT_MAX_CHARS),
    editedPath,
    command: command?.slice(0, KEPT_COMMAND_MAX_CHARS) ?? null,
    onlyReads: READING_TOOLS.has(name),
    ok: error === null,
    didRun: !call.wasRefused,
    error: detail?.slice(0, KEPT_TEXT_MAX_CHARS) ?? null,
    backgroundId: command && backgroundIdOf(call),
  }
}

function createTaskBoard() {
  let tasks = new Map<string, PlannedTask>()

  function replaceAll(todos: unknown): void {
    if (!Array.isArray(todos)) return
    tasks = new Map(
      todos.map((todo, index) => {
        const { content, status } = asRecord(todo)
        const isDone = ENDED_TASK_STATUSES.has(String(status))
        return [`todo-${index}`, { text: String(content ?? ''), isDone }]
      }),
    )
  }

  function update(input: Json): void {
    const task = tasks.get(String(input.taskId))
    if (!task) return
    task.text = textAt(input, 'subject') ?? task.text
    const status = textAt(input, 'status')
    if (status) task.isDone = ENDED_TASK_STATUSES.has(status)
  }

  return {
    follow(call: ToolCallFacts): void {
      if (call.agentId || call.error !== null) return
      const input = asRecord(call.input)
      if (call.name === 'TodoWrite') replaceAll(input.todos)
      if (call.name === 'TaskUpdate') update(input)
      if (call.name !== 'TaskCreate') return
      const id = outputText(call.output).match(CREATED_TASK)?.[1]
      const text = textAt(input, 'subject')
      if (id && text) tasks.set(id, { text, isDone: false })
    },
    open: () =>
      [...tasks.values()].filter(task => !task.isDone).map(task => task.text),
  }
}

export function createToolHistory(projectFolder: string): ToolHistory {
  const records: ToolRecord[] = []
  const board = createTaskBoard()

  function settleBackgroundCommand(output: string): void {
    const id = output.match(FINISHED_TASK_ID)?.[1]
    const exitCode = output.match(FINISHED_TASK_EXIT_CODE)?.[1]
    const started = records.find(record => record.backgroundId === id)
    if (!id || exitCode === undefined || !started) return
    started.ok = exitCode === '0'
    started.error = started.ok ? null : `Exit code ${exitCode}`
    started.backgroundId = null
  }

  return {
    add(rawCall) {
      const call = unwrap(rawCall)
      if (call.name === 'TaskOutput') {
        settleBackgroundCommand(outputText(call.output))
      }
      board.follow(call)
      records.push(toRecord(call, projectFolder))
    },
    records: () => records,
    openTasks: board.open,
  }
}
