import { spawnSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { applyNoteEdits, isBetter, type NoteEdit, type Score } from './gate'

const MAX_EDITS = 4
const MAX_NOTES_CHARS = 3_000
const MAX_TRACE_CHARS = 6_000
const MAX_TRACES = 6

const { values } = parseArgs({
  options: {
    ccz: { type: 'string', default: 'dist/cli.js' },
    settings: { type: 'string' },
    notes: { type: 'string', default: 'evals/notes/open-models.md' },
    teacher: { type: 'string', default: 'sonnet' },
    'teacher-settings': { type: 'string' },
    rounds: { type: 'string', default: '2' },
    repeat: { type: 'string', default: '1' },
    minutes: { type: 'string', default: '6' },
    parallel: { type: 'string', default: '1' },
    out: { type: 'string', default: 'evals/results/tuning' },
  },
})

type RunResult = {
  passed: number
  total: number
  seconds: number
  results: { id: string; run: number; passed: boolean; seconds: number }[]
}

function runBenchmark(split: string, notes: string, label: string): void {
  const args = [
    'evals/run.ts',
    ...['--ccz', values.ccz, '--split', split, '--notes', notes],
    ...['--repeat', values.repeat, '--minutes', values.minutes],
    ...['--parallel', values.parallel, '--label', label, '--out', values.out],
    ...(values.settings ? ['--settings', values.settings] : []),
  ]
  const run = spawnSync('bun', args, { stdio: 'inherit' })
  if (run.status !== 0) throw new Error(`The benchmark stopped: ${label}`)
}

async function readRun(label: string): Promise<RunResult> {
  return JSON.parse(await readFile(join(values.out, `${label}.json`), 'utf8'))
}

async function score(
  split: string,
  notes: string,
  label: string,
): Promise<Score> {
  runBenchmark(split, notes, label)
  const { passed, total, seconds } = await readRun(label)
  return { passed, total, seconds }
}

async function readTraces(label: string): Promise<string> {
  const { results } = await readRun(label)
  const folder = join(values.out, `${label}-traces`)
  const files = await readdir(folder).catch(() => [] as string[])
  const worst = [...results].sort(
    (a, b) => Number(a.passed) - Number(b.passed) || b.seconds - a.seconds,
  )
  const parts: string[] = []
  for (const result of worst.slice(0, MAX_TRACES)) {
    const name = `${result.id}-${result.run}.txt`
    if (!files.includes(name)) continue
    const trace = await readFile(join(folder, name), 'utf8')
    parts.push(
      `## ${result.id}: ${result.passed ? 'passed' : 'FAILED'} after ${result.seconds} seconds\n${trace.slice(-MAX_TRACE_CHARS)}`,
    )
  }
  return parts.join('\n\n')
}

function teacherPrompt(
  notes: string,
  traces: string,
  rejected: string[],
): string {
  return `You improve the short working notes that a coding model gets in its system prompt. The model is weaker than you. It works in a terminal harness with the tools Bash, Read, Write, Edit, MultiEdit, Grep and Glob.

Below are its current notes and what it did on practice tasks, worst first. Find habits that cost it a task or a lot of time and that a general rule could prevent.

Rules for your edits:
- At most ${MAX_EDITS} edits. Fewer is better. No edits is a good answer when the notes are fine.
- Each rule must help on many coding tasks. Never mention a task, file name, value or answer from the traces.
- Delete a rule that the traces show to be useless or harmful.
- Keep every rule to one or two plain sentences. All notes together stay under ${MAX_NOTES_CHARS} characters.
${rejected.length ? `\nThese edits were tried and did not help. Do not repeat them:\n${rejected.map(edit => `- ${edit}`).join('\n')}\n` : ''}
Answer with one JSON object and nothing else:
{"edits":[{"op":"add","text":"new rule","why":"what in the traces shows the need"},{"op":"replace","find":"exact text of a current rule","text":"new rule","why":"..."},{"op":"delete","find":"exact text of a current rule","why":"..."}]}

# Current notes
${notes}

# Practice runs
${traces}`
}

function askTeacher(prompt: string): NoteEdit[] {
  const args = [
    resolve(values.ccz),
    ...['-p', '--model', values.teacher, '--output-format', 'json'],
    ...['--disallowedTools', 'Bash,Write,Edit,Read,Agent,WebFetch,WebSearch'],
    ...(values['teacher-settings']
      ? ['--settings', resolve(values['teacher-settings'])]
      : []),
  ]
  const reply = spawnSync('node', args, {
    input: prompt,
    encoding: 'utf8',
    maxBuffer: 50_000_000,
    timeout: 5 * 60_000,
  })
  const report = JSON.parse(reply.stdout.trim().split('\n').at(-1) ?? '')
  if (report.is_error) throw new Error(`The teacher failed: ${report.result}`)
  const json = /\{[\s\S]*\}/.exec(report.result)?.[0]
  const edits = json ? (JSON.parse(json).edits as NoteEdit[]) : []
  return edits.slice(0, MAX_EDITS)
}

const show = (value: Score) =>
  `${value.passed}/${value.total} passed in ${value.seconds}s`

async function tune(): Promise<void> {
  await mkdir(values.out, { recursive: true })
  let bestFile = resolve(values.notes)
  let best = await score('exam', bestFile, 'exam-0')
  console.log(`Start: ${show(best)}`)
  const rejected: string[] = []

  for (let round = 1; round <= Number(values.rounds); round++) {
    const notes = await readFile(bestFile, 'utf8')
    runBenchmark('practice', bestFile, `practice-${round}`)
    const edits = askTeacher(
      teacherPrompt(notes, await readTraces(`practice-${round}`), rejected),
    )
    const candidate = applyNoteEdits(notes, edits, MAX_NOTES_CHARS)
    if (!candidate) {
      console.log(`Round ${round}: no usable edits`)
      continue
    }
    const candidateFile = resolve(values.out, `candidate-${round}.md`)
    await writeFile(candidateFile, candidate)
    for (const edit of edits)
      console.log(`  ${edit.op}: ${edit.text ?? edit.find} (${edit.why})`)
    const result = await score('exam', candidateFile, `exam-${round}`)
    if (isBetter(result, best)) {
      console.log(`Round ${round}: KEPT, ${show(result)}, before ${show(best)}`)
      best = result
      bestFile = candidateFile
    } else {
      console.log(
        `Round ${round}: rejected, ${show(result)}, best stays ${show(best)}`,
      )
      rejected.push(...edits.map(edit => edit.text ?? `delete: ${edit.find}`))
    }
  }

  console.log(
    bestFile === resolve(values.notes)
      ? 'No change was good enough. The notes stay as they are.'
      : `Best notes: ${bestFile}\nCheck them on tasks they never saw: bun evals/run.ts --level hard --notes "${bestFile}"\nThen read them and copy them to ~/.zaniicode/model-notes/<model>.md to use them.`,
  )
}

await tune()
