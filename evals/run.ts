import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { HARD_TASKS } from './hardTasks'
import { checkSource, type EvalTask, TASKS } from './tasks'

const CHECK_FILE = 'hidden-check.ts'
const CHECK_TIMEOUT_MS = 30_000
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

type Result = {
  id: string
  run: number
  passed: boolean
  seconds: number
  turns: number
  outputTokens: number
  timedOut: boolean
  reason: string
}

type Attempt = { task: EvalTask; run: number }

type Finished = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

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
  },
})

function stopTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32')
    spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' })
  else process.kill(pid, 'SIGKILL')
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  input = '',
): Promise<Finished> {
  return new Promise(done => {
    const child = spawn(command, args, {
      cwd,
      stdio: 'pipe',
      windowsHide: true,
      env: {
        ...process.env,
        CCZ_HEADLESS_MEMORY: '0',
        ...(values.notes
          ? { CCZ_MODEL_NOTES_FILE: resolve(values.notes) }
          : {}),
      },
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      stopTree(child.pid)
    }, timeoutMs)
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', error => {
      clearTimeout(timer)
      done({ code: null, stdout, stderr: String(error), timedOut })
    })
    child.on('close', code => {
      clearTimeout(timer)
      done({ code, stdout, stderr, timedOut })
    })
    child.stdin.on('error', () => clearTimeout(timer))
    child.stdin.end(input)
  })
}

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

function readReport(stdout: string) {
  try {
    const report = JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
    return {
      turns: Number(report.num_turns ?? 0),
      outputTokens: Number(report.usage?.output_tokens ?? 0),
      error: report.is_error
        ? String(report.result ?? report.subtype).slice(0, 160)
        : '',
    }
  } catch {
    return { turns: 0, outputTokens: 0, error: 'no report' }
  }
}

async function createFolder(task: EvalTask): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), `ccz-eval-${task.id}-`))
  for (const [name, text] of Object.entries(task.files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    await writeFile(join(folder, name), text)
  }
  return folder
}

async function runTask({ task, run }: Attempt): Promise<Result> {
  const folder = await createFolder(task)
  const started = Date.now()
  const agent = await runProcess(
    'node',
    agentArgs(),
    folder,
    Number(values.minutes) * 60_000,
    task.prompt,
  )
  const seconds = Math.round((Date.now() - started) / 1000)
  const report = readReport(agent.stdout)

  await writeFile(join(folder, CHECK_FILE), checkSource(task))
  const check = await runProcess('bun', [CHECK_FILE], folder, CHECK_TIMEOUT_MS)
  const passed = check.code === 0
  await writeFile(
    join(traceFolder, `${task.id}-${run}.txt`),
    `${task.prompt}\n\n${readTrace(agent.stdout)}\n\n${passed ? 'The hidden check passed.' : 'The hidden check failed.'}\n`,
  )
  const failure = check.stderr.split('\n').find(line => /error/i.test(line))

  if (values.keep) console.log(`  kept ${folder}`)
  else
    await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(
      error => console.error(`could not remove ${folder}: ${error}`),
    )

  return {
    id: task.id,
    run,
    passed,
    seconds,
    turns: report.turns,
    outputTokens: report.outputTokens,
    timedOut: agent.timedOut,
    reason: passed
      ? ''
      : [report.error, failure?.trim().slice(0, 160)]
          .filter(Boolean)
          .join(' | '),
  }
}

function selectTasks(): EvalTask[] {
  const all = [...TASKS, ...HARD_TASKS]
  const names = values.only?.split(',')
  const unknown = names?.filter(name => !all.some(task => task.id === name))
  if (unknown?.length) throw new Error(`Unknown tasks: ${unknown.join(', ')}`)
  if (names) return all.filter(task => names.includes(task.id))
  const levels = { normal: TASKS, hard: HARD_TASKS, all }
  const chosen = levels[values.level as keyof typeof levels] ?? TASKS
  if (values.split === 'all') return chosen
  const rest = values.split === 'practice' ? 0 : 1
  return chosen.filter((_, index) => index % 2 === rest)
}

function printResult(result: Result): void {
  console.log(
    [
      result.passed ? 'PASS' : 'FAIL',
      result.id.padEnd(22),
      `${result.seconds}s`.padStart(5),
      `${result.turns} turns`.padStart(9),
      `${result.outputTokens} out`.padStart(10),
      result.timedOut ? 'TIMEOUT' : '',
      result.reason,
    ].join(' '),
  )
}

const queue: Attempt[] = Array.from(
  { length: Number(values.repeat) },
  (_, index) => selectTasks().map(task => ({ task, run: index + 1 })),
).flat()
const traceFolder = resolve(values.out, `${values.label}-traces`)
await mkdir(traceFolder, { recursive: true })
const total = queue.length
const results: Result[] = []

async function takeTasks(): Promise<void> {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const result = await runTask(next)
    results.push(result)
    printResult(result)
  }
}

await Promise.all(Array.from({ length: Number(values.parallel) }, takeTasks))

const sum = (pick: (result: Result) => number) =>
  results.reduce((value, result) => value + pick(result), 0)
const summary = {
  label: values.label,
  passed: results.filter(result => result.passed).length,
  total,
  seconds: sum(result => result.seconds),
  turns: sum(result => result.turns),
  outputTokens: sum(result => result.outputTokens),
}
await mkdir(values.out, { recursive: true })
await writeFile(
  join(values.out, `${values.label}.json`),
  `${JSON.stringify({ ...summary, results }, null, 2)}\n`,
)
console.log(JSON.stringify(summary))
