import { getMainLoopModelOverride } from '../../bootstrap/state.js'
import { currentModelProfile } from './modelProfile.js'
import { getAPIProvider } from './providers.js'
import { activeServerProfile } from './serverProfile.js'

const OPEN_MODEL = /qwen|glm|deepseek|llama|mistral|gemma|mimo|gpt-oss/i
const MAX_PARAMETER_CHARS = 160
const MAX_DESCRIPTION_CHARS = 700
const MAX_SKILL_CHARS = 100

const LEAN_TOOLS = new Set([
  'Bash',
  'Read',
  'Edit',
  'MultiEdit',
  'Write',
  'Glob',
  'Grep',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskOutput',
  'AskUserQuestion',
  'ExitPlanMode',
  'Skill',
  'StructuredOutput',
  'SearchExtraTools',
  'ExecuteExtraTool',
])

const LEAN_DESCRIPTIONS: Record<string, string> = {
  Bash: `Run a shell command and return its output. The shell is bash, also on Windows. Quote paths that contain spaces. Join commands that depend on each other with &&. Commands cannot ask for input. Set run_in_background for a command that keeps running, such as a server, and read it later with TaskOutput. Use Read, Edit, Write, Glob and Grep for files instead of cat, sed, echo, find and grep. Do not commit, push, delete branches or reset unless the user asked for it.`,
  TodoWrite: `Keep a task list for work with three or more steps. Send the whole list each time. Keep one item in_progress. Mark an item completed as soon as it is done and checked, and say in verifiedBy how you checked it. Do not use it for a single simple step.`,
  AskUserQuestion: `Ask the user one to four questions with two to four answer options each. Use it only when you cannot continue without the answer.`,
  ExitPlanMode: `Use in plan mode when the plan is ready. It asks the user to approve the plan. Do not start work before the approval.`,
  SearchExtraTools: `Find tools that are not in your list, for example web search, web pages, sub-agents, notebooks and connected services. Give a few words or "select:<exact name>". Then run the tool you found with ExecuteExtraTool.`,
  ExecuteExtraTool: `Run a tool that SearchExtraTools found. Give its exact name and its parameters as an object.`,
  Skill: `Load the instructions of a skill by its exact name from the skill list. Use it when the task matches a skill, before other work.`,
  Read: `Read a file. Lines come with numbers. Use offset and limit for a part of a large file. It also reads images, PDF files and notebooks. Read a file before you change it.`,
  Grep: `Search file contents with a regular expression. output_mode "content" shows lines, "files_with_matches" shows paths, "count" counts, and "outline" lists the functions and classes of the files in path. show_function adds the function each match sits in.`,
}

type JsonSchema = Record<string, unknown>
type ToolSchema = {
  name?: string
  description?: string
  input_schema?: unknown
}

export function isOpenModel(model: string): boolean {
  return OPEN_MODEL.test(model)
}

type LeanChoice = {
  provider: string
  model?: string
  signedIn?: boolean
  override?: string
  serverSetting?: 'lean' | 'full'
  profileStyle?: 'lean' | 'full'
}

export function chooseLeanMode(choice: LeanChoice): boolean {
  if (choice.provider !== 'openai' || choice.signedIn) return false
  const wanted = choice.override ?? choice.serverSetting
  if (wanted === 'lean' || wanted === 'full') return wanted === 'lean'
  if (choice.profileStyle) return choice.profileStyle === 'lean'
  return isOpenModel(choice.model ?? '')
}

export function currentMainModel(): string | undefined {
  const override = getMainLoopModelOverride()
  return typeof override === 'string' ? override : process.env.OPENAI_MODEL
}

export function isLeanMode(): boolean {
  return chooseLeanMode({
    provider: getAPIProvider(),
    model: currentMainModel(),
    signedIn: Boolean(process.env.OPENAI_AUTH_MODE),
    override: process.env.CCZ_PROMPT,
    serverSetting: activeServerProfile()?.prompt,
    profileStyle: currentModelProfile()?.chosen.promptStyle,
  })
}

export function isHiddenInLeanMode(toolName: string): boolean {
  return isLeanMode() && !LEAN_TOOLS.has(toolName)
}

function firstSentences(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'))
  return end > limit / 3
    ? cut.slice(0, end + 1)
    : `${cut.slice(0, cut.lastIndexOf(' '))}...`
}

function shortenParameters(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(shortenParameters)
  if (typeof schema !== 'object' || schema === null) return schema
  return Object.fromEntries(
    Object.entries(schema as JsonSchema).map(([key, value]) => [
      key,
      key === 'description' && typeof value === 'string'
        ? firstSentences(value, MAX_PARAMETER_CHARS)
        : shortenParameters(value),
    ]),
  )
}

export function toLeanTool<T>(tool: T): T {
  const { name = '', description = '', input_schema } = tool as ToolSchema
  return {
    ...tool,
    description:
      LEAN_DESCRIPTIONS[name] ??
      firstSentences(description, MAX_DESCRIPTION_CHARS),
    input_schema: shortenParameters(input_schema),
  }
}

export function toLeanToolList(names: string[]): string[] {
  const perServer = new Map<string, number>()
  const own: string[] = []
  for (const name of names) {
    const server = /^(mcp__.+?)__/.exec(name)?.[1]
    if (server) perServer.set(server, (perServer.get(server) ?? 0) + 1)
    else own.push(name)
  }
  return [
    ...own,
    ...[...perServer].map(([server, count]) => `${server}__* (${count} tools)`),
  ]
}

export function toLeanSkillLine(name: string, description: string): string {
  return `- ${name}: ${firstSentences(description.replace(/\s+/g, ' '), MAX_SKILL_CHARS)}`
}
