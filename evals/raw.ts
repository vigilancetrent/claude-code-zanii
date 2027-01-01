import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { HARD_TASKS } from './hardTasks'
import type { EvalTask } from './tasks'
import {
  createFolder,
  removeFolder,
  runHiddenCheck,
  writeFiles,
} from './workspace'

const MAX_OUTPUT_TOKENS = 32_000
const MS_PER_MINUTE = 60_000
const FILE_BLOCK = /=== FILE: (.+?) ===\n([\s\S]*?)\n=== END FILE ===/g

const ANSWER_FORMAT = `Reply with every file you create or change, each one complete, in exactly this form and nothing else after the files:

=== FILE: path/from/project/root ===
<full file content>
=== END FILE ===`

const STRONG_PROMPT = `You are a careful senior engineer. You cannot run code, so reason it through.
Work in this order:
1. List every requirement in the request, including the ones that are only implied by the existing code.
2. Read the existing files and find the real cause or the right place for the change.
3. Write the change. Keep the existing public names and behaviour unless the request says otherwise.
4. Check your answer against each requirement and against edge cases (empty input, repeated calls, wrong order, errors), and fix what fails before you answer.`

export type RawResult = {
  id: string
  passed: boolean
  reason: string
  seconds: number
  outputTokens: number | null
}

export function parseFileBlocks(answer: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const match of answer.matchAll(FILE_BLOCK)) {
    const name = match[1].trim()
    if (name.includes('..') || /^([a-zA-Z]:|[\\/])/.test(name)) continue
    files[name] = `${match[2]}\n`
  }
  return files
}

export function buildRawMessages(
  task: EvalTask,
  style: string,
): { role: string; content: string }[] {
  const fileText = Object.entries(task.files)
    .map(([name, text]) => `=== FILE: ${name} ===\n${text}\n=== END FILE ===`)
    .join('\n\n')
  const user = `${task.prompt}\n\nThe project files:\n\n${fileText}\n\n${ANSWER_FORMAT}`
  if (style !== 'strong') return [{ role: 'user', content: user }]
  return [
    { role: 'system', content: STRONG_PROMPT },
    { role: 'user', content: user },
  ]
}

function serverSettings(path: string): { baseUrl: string; apiKey: string } {
  const env = JSON.parse(readFileSync(path, 'utf8')).env ?? {}
  if (!env.OPENAI_BASE_URL) throw new Error(`No OPENAI_BASE_URL in ${path}`)
  return {
    baseUrl: String(env.OPENAI_BASE_URL).replace(/\/$/, ''),
    apiKey: String(env.OPENAI_API_KEY ?? ''),
  }
}

async function runTask(
  task: EvalTask,
  options: {
    baseUrl: string
    apiKey: string
    model: string
    style: string
    timeoutMs: number
  },
): Promise<RawResult> {
  const started = Date.now()
  const seconds = () => Math.round((Date.now() - started) / 1000)
  const failed = (reason: string): RawResult => ({
    id: task.id,
    passed: false,
    reason,
    seconds: seconds(),
    outputTokens: null,
  })
  let body: {
    choices?: { message?: { content?: string }; finish_reason?: string }[]
    usage?: { completion_tokens?: number }
    error?: { message?: string }
  }
  try {
    const response = await fetch(`${options.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model: options.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: buildRawMessages(task, options.style),
      }),
      signal: AbortSignal.timeout(options.timeoutMs),
    })
    body = await response.json()
    if (!response.ok)
      return failed(
        `model error: ${body.error?.message?.slice(0, 160) ?? response.status}`,
      )
  } catch (error) {
    return failed(`request failed: ${String(error).slice(0, 160)}`)
  }
  const answer = body.choices?.[0]?.message?.content ?? ''
  const files = parseFileBlocks(answer)
  const outputTokens = body.usage?.completion_tokens ?? null
  if (Object.keys(files).length === 0)
    return {
      ...failed(
        `no files in the answer (finish: ${body.choices?.[0]?.finish_reason})`,
      ),
      outputTokens,
    }
  const folder = await createFolder(task)
  try {
    await writeFiles(folder, files)
    const check = await runHiddenCheck(task, folder)
    return {
      id: task.id,
      passed: check.passed,
      reason: check.reason,
      seconds: seconds(),
      outputTokens,
    }
  } finally {
    await removeFolder(folder)
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      settings: {
        type: 'string',
        default: join(homedir(), '.zaniicode', 'settings.json'),
      },
      model: { type: 'string' },
      style: { type: 'string', default: 'minimal' },
      split: { type: 'string', default: 'all' },
      minutes: { type: 'string', default: '15' },
      label: { type: 'string', default: 'raw' },
      out: { type: 'string', default: 'evals/results' },
    },
  })
  if (!values.model) throw new Error('--model is required')
  const server = serverSettings(resolve(values.settings))
  const rest = values.split === 'practice' ? 0 : 1
  const tasks =
    values.split === 'all'
      ? HARD_TASKS
      : HARD_TASKS.filter((_, index) => index % 2 === rest)
  const results: RawResult[] = []
  await mkdir(values.out, { recursive: true })
  for (const task of tasks) {
    const result = await runTask(task, {
      ...server,
      model: values.model,
      style: values.style,
      timeoutMs: Number(values.minutes) * MS_PER_MINUTE,
    })
    results.push(result)
    console.log(
      `${result.passed ? 'PASS' : 'FAIL'} ${task.id} ${result.seconds}s ${result.reason}`,
    )
    await writeFile(
      join(values.out, `${values.label}.json`),
      JSON.stringify(
        {
          label: values.label,
          arm: `raw-${values.style}`,
          model: values.model,
          passed: results.filter(item => item.passed).length,
          total: results.length,
          results,
        },
        null,
        2,
      ),
    )
  }
  const passed = results.filter(item => item.passed).length
  console.log(`${passed}/${results.length} passed`)
}

if (import.meta.main) await main()
