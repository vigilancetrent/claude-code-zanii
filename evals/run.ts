import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { frozenBuildHash } from './freeze'
import { HARD_TASKS } from './hardTasks'
import { LONG_TASKS } from './long'
import { measureCpuBusy } from './machine'
import { createStreamClock, judgeRun, modelWaitMs, readReport } from './outcome'
import { runProcess, stopAllOnInterrupt } from './processes'
import { reportRun } from './report'
import {
  buildRunFile,
  changedSettings,
  keepPreviousRunFile,
  readRunFile,
  remainingAttempts,
  type Result,
  type RunSettings,
  saveRunFile,
} from './results'
import { checkSource, type EvalTask, TASKS } from './tasks'
import { createFolder, removeFolder, runHiddenCheck } from './workspace'

const HASH_LENGTH = 16
const MISSING_FILE = 'missing'
const ALLOWED_TOOLS = [
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  ...['bun', 'node', 'ls', 'cat', 'rm', 'mkdir', 'grep', 'wc', 'sort'].map(
    command => `Bash(${command}:*)`,
  ),
].join(',')
const AGENT_STARTING_TOOLS = [
  'Agent',
  'Workflow',
  'Skill',
  'TeamCreate',
  'SendMessage',
].join(',')
const AGENT_CHOICES = ['on', 'off']
const ENV_FORM = /^[A-Za-z_][A-Za-z0-9_]*=/
const CONFIG_HOME_VARIABLE = 'CLAUDE_CONFIG_DIR'

type Attempt = { id: string; run: number; task: EvalTask }

const { values } = parseArgs({
  options: {
    ccz: { type: 'string', default: 'dist/cli.js' },
    settings: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    label: { type: 'string', default: 'run' },
    only: { type: 'string' },
    level: { type: 'string', default: 'normal' },
    parallel: { type: 'string', default: '1' },
    minutes: { type: 'string', default: '6' },
    out: { type: 'string', default: 'evals/results' },
    keep: { type: 'boolean', default: false },
    repeat: { type: 'string', default: '1' },
    split: { type: 'string', default: 'all' },
    notes: { type: 'string' },
    resume: { type: 'boolean', default: false },
    agents: { type: 'string', default: 'on' },
    'clean-home': { type: 'boolean', default: false },
    env: { type: 'string', multiple: true, default: [] },
  },
})

if (!AGENT_CHOICES.includes(values.agents))
  throw new Error('--agents must be on or off')
const badEnv = values.env.filter(pair => !ENV_FORM.test(pair))
if (badEnv.length)
  throw new Error(`--env must be NAME=VALUE, got: ${badEnv.join(', ')}`)
const armEnv = Object.fromEntries(
  values.env.map(pair => {
    const at = pair.indexOf('=')
    return [pair.slice(0, at), pair.slice(at + 1)]
  }),
)

function agentArgs(): string[] {
  return [
    resolve(values.ccz),
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
    '--allowedTools',
    ALLOWED_TOOLS,
    ...(values.agents === 'off'
      ? ['--disallowedTools', AGENT_STARTING_TOOLS]
      : []),
    ...(values.settings ? ['--settings', resolve(values.settings)] : []),
    ...(values.model ? ['--model', values.model] : []),
    ...(values.effort ? ['--effort', values.effort] : []),
  ]
}

function blockText(block: {
  type: string
  text?: string
  name?: string
  input?: unknown
  content?: unknown
  is_error?: boolean
  thinking?: string
}): string {
  const short = (value: unknown, limit: number) =>
    (typeof value === 'string' ? value : JSON.stringify(value ?? '')).slice(
      0,
      limit,
    )
  if (block.type === 'thinking')
    return `(thought ${block.thinking?.length ?? 0} characters)`
  if (block.type === 'tool_use')
    return `CALL ${block.name} ${short(block.input, 600)}`
  if (block.type === 'tool_result')
    return `${block.is_error ? 'ERROR' : 'RESULT'} ${short(block.content, 500)}`
  return `TEXT ${short(block.text, 500)}`
}

function readTrace(stdout: string): string {
  return stdout
    .split('\n')
    .flatMap(line => {
      try {
        const content = JSON.parse(line).message?.content
        return Array.isArray(content) ? content.map(blockText) : []
      } catch {
        return []
      }
    })
    .join('\n')
}

function selectTasks(): EvalTask[] {
  const all = [...TASKS, ...HARD_TASKS, ...LONG_TASKS]
  const names = values.only?.split(',')
  const unknown = names?.filter(name => !all.some(task => task.id === name))
  if (unknown?.length) throw new Error(`Unknown tasks: ${unknown.join(', ')}`)
  if (names) return all.filter(task => names.includes(task.id))
  const levels = new Map([
    ['normal', TASKS],
    ['hard', HARD_TASKS],
    ['long', LONG_TASKS],
    ['all', [...TASKS, ...HARD_TASKS]],
  ])
  const chosen = levels.get(values.level)
  if (!chosen) throw new Error(`Unknown level: ${values.level}`)
  if (values.split === 'all') return chosen
  const rest = values.split === 'practice' ? 0 : 1
  return chosen.filter((_, index) => index % 2 === rest)
}

function positive(name: string, text: string): number {
  const value = Number(text)
  if (!(value > 0) || !Number.isFinite(value))
    throw new Error(`--${name} must be a number above 0`)
  return value
}

const hashText = (text: string | Buffer) =>
  createHash('sha256').update(text).digest('hex').slice(0, HASH_LENGTH)

function hashFile(path: string | undefined): string {
  if (!path) return ''
  return existsSync(path) ? hashText(readFileSync(path)) : MISSING_FILE
}

function describeSettings(selected: EvalTask[]): RunSettings {
  const usesLongTasks = selected.some(task => LONG_TASKS.includes(task))
  const tasks = [
    ...TASKS,
    ...HARD_TASKS,
    ...(usesLongTasks ? LONG_TASKS : []),
  ].map(task => [task.id, task.prompt, task.files, checkSource(task)])
  return {
    ccz: resolve(values.ccz),
    cczHash: hashFile(values.ccz),
    settings: values.settings ? resolve(values.settings) : '',
    settingsHash: hashFile(values.settings),
    model: values.model ?? '',
    effort: values.effort ?? '',
    minutes: values.minutes,
    notes: values.notes ? resolve(values.notes) : '',
    notesHash: hashFile(values.notes),
    tasksHash: hashText(JSON.stringify(tasks)),
    agents: values.agents,
    cleanHome: values['clean-home'] ? 'on' : 'off',
    env: [...values.env].sort().join(' '),
    buildHash: frozenBuildHash(values.ccz),
  }
}

async function runAgent(
  { id, run, task }: Attempt,
  folder: string,
  started: number,
  home: string | undefined,
): Promise<Result> {
  const cpuBusyAtStart = await measureCpuBusy()
  const clock = createStreamClock()
  const agentStarted = Date.now()
  const agent = await runProcess('node', agentArgs(), {
    cwd: folder,
    timeoutMs: positive('minutes', values.minutes) * 60_000,
    input: task.prompt,
    onStdout: clock.take,
    env: {
      ...armEnv,
      CCZ_HEADLESS_MEMORY: '0',
      ...(values.notes ? { CCZ_MODEL_NOTES_FILE: resolve(values.notes) } : {}),
      ...(home ? { [CONFIG_HOME_VARIABLE]: home } : {}),
    },
  })
  const ended = Date.now()
  const seconds = Math.round((ended - started) / 1000)
  const report = readReport(agent.stdout)
  const check = await runHiddenCheck(task, folder)
  await writeFile(
    join(traceFolder, `${id}-${run}.txt`),
    `${task.prompt}\n\n${readTrace(agent.stdout)}\n\n${check.passed ? 'The hidden check passed.' : 'The hidden check failed.'}\n`,
  )
  return {
    id,
    run,
    ...judgeRun(agent, report, check),
    checkPassed: check.passed,
    seconds,
    turns: report.turns,
    requests: report.requests,
    inputTokens: report.inputTokens,
    cachedTokens: report.cachedTokens,
    outputTokens: report.outputTokens,
    tokensKnown: report.finished,
    ...(report.apiSeconds === undefined
      ? {}
      : { apiSeconds: report.apiSeconds }),
    modelWaitSeconds: Math.round(
      modelWaitMs(clock.stamps, agentStarted, ended) / 1000,
    ),
    ...(cpuBusyAtStart === undefined ? {} : { cpuBusyAtStart }),
    agentCalls: report.agentCalls,
    timedOut: agent.timedOut,
    model: report.model,
  }
}

async function runTask(attempt: Attempt): Promise<Result> {
  const started = Date.now()
  let folder: string | undefined
  let home: string | undefined
  try {
    folder = await createFolder(attempt.task)
    if (values['clean-home'])
      home = await mkdtemp(join(tmpdir(), 'ccz-eval-home-'))
    return await runAgent(attempt, folder, started, home)
  } catch (error) {
    return {
      id: attempt.id,
      run: attempt.run,
      passed: false,
      outcome: 'runner error',
      reason: String(error),
      seconds: Math.round((Date.now() - started) / 1000),
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      tokensKnown: false,
      timedOut: false,
    }
  } finally {
    if (home) await removeFolder(home)
    if (folder && values.keep) console.log(`  kept ${folder}`)
    else if (folder) await removeFolder(folder)
  }
}

function printResult(result: Result, finished: number, total: number): void {
  console.log(
    [
      `${finished}/${total}`,
      result.passed ? 'PASS' : 'FAIL',
      result.id.padEnd(26),
      `${result.seconds}s`.padStart(5),
      `${result.turns} turns`.padStart(9),
      `${result.outputTokens} out`.padStart(10),
      result.passed ? '' : `${result.outcome}: ${result.reason}`,
    ].join(' '),
  )
}

function loadFinished(path: string, runSettings: RunSettings): Result[] {
  if (!values.resume) {
    keepPreviousRunFile(path)
    return []
  }
  if (!existsSync(path)) return []
  const previous = readRunFile(path)
  const changed = changedSettings(previous.runSettings, runSettings)
  if (changed.length)
    throw new Error(
      `Cannot resume ${path}, these are different: ${changed.join(', ')}. Use the same options, or another --label.`,
    )
  return previous.results
}

stopAllOnInterrupt()
const repeat = positive('repeat', values.repeat)
const parallel = positive('parallel', values.parallel)
positive('minutes', values.minutes)
const selected = selectTasks()
const planned: Attempt[] = Array.from({ length: repeat }, (_, index) =>
  selected.map(task => ({ id: task.id, run: index + 1, task })),
).flat()
const traceFolder = resolve(values.out, `${values.label}-traces`)
await mkdir(traceFolder, { recursive: true })
const resultPath = join(values.out, `${values.label}.json`)
const runSettings = describeSettings(selected)
const results = loadFinished(resultPath, runSettings)
const queue = remainingAttempts(planned, results)
const total = results.length + queue.length
if (values.resume) console.log(`${results.length} of ${total} runs are done`)

const save = () => {
  const content = buildRunFile(values.label, runSettings, results, total)
  saveRunFile(resultPath, content)
  return content
}

async function takeTasks(): Promise<void> {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const result = await runTask(next)
    results.push(result)
    save()
    printResult(result, results.length, total)
  }
}

await Promise.all(Array.from({ length: parallel }, takeTasks))
console.log(`\n${reportRun(save())}`)
