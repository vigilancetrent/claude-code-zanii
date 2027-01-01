import { expect, test } from 'bun:test'
import { HARD_TASKS } from '../hardTasks'
import { LONG_TASKS } from '../long'
import { REFERENCES } from '../references'
import type { Edit, Reference } from '../references/types'
import type { EvalTask } from '../tasks'
import { createFolder, removeFolder, runHiddenCheck } from '../workspace'

const TASK_COUNT = 30
const LONG_TASK_COUNT = 4
const PROVEN_TASKS = [...HARD_TASKS, ...LONG_TASKS]
const PROOFS_IN_A_ROW = 3
const TEST_TIMEOUT_MS = 600_000
const PARALLEL_CHECKS = 4

type Files = Record<string, string>

function solve(task: EvalTask, reference: Reference): Files {
  const files = { ...task.files, ...reference.files }
  for (const name of reference.removed ?? []) delete files[name]
  return files
}

function applyEdits(files: Files, edits: Edit[]): Files {
  const changed = { ...files }
  for (const { file, find, put } of edits) {
    if (changed[file]?.split(find).length !== 2)
      throw new Error(`"${find}" must be in ${file} exactly once`)
    changed[file] = changed[file].replace(find, () => put)
  }
  return changed
}

let freePlaces = PARALLEL_CHECKS
const waiting: (() => void)[] = []

async function takePlace(): Promise<void> {
  if (freePlaces > 0) freePlaces--
  else await new Promise<void>(resolve => waiting.push(resolve))
}

function leavePlace(): void {
  const next = waiting.shift()
  if (next) next()
  else freePlaces++
}

async function judge(task: EvalTask, files: Files) {
  await takePlace()
  const folder = await createFolder({ ...task, files })
  try {
    return await runHiddenCheck(task, folder)
  } finally {
    await removeFolder(folder)
    leavePlace()
  }
}

async function judgeInARow(task: EvalTask, files: Files) {
  const results: Awaited<ReturnType<typeof judge>>[] = []
  for (let proof = 0; proof < PROOFS_IN_A_ROW; proof++)
    results.push(await judge(task, files))
  return results
}

test('there are 30 hard and 4 long tasks with their own names and a reference answer', () => {
  const ids = PROVEN_TASKS.map(task => task.id)
  expect(new Set(HARD_TASKS.map(task => task.id)).size).toBe(TASK_COUNT)
  expect(new Set(ids).size).toBe(TASK_COUNT + LONG_TASK_COUNT)
  expect(Object.keys(REFERENCES).sort()).toEqual([...ids].sort())
})

test('at least half of the hard tasks have a wrong answer to reject', () => {
  const withWrong = Object.values(REFERENCES).filter(
    reference => reference.wrong.length > 0,
  )
  expect(withWrong.length).toBeGreaterThanOrEqual(TASK_COUNT / 2)
})

test('every long task has a wrong answer to reject', () => {
  for (const task of LONG_TASKS)
    expect(REFERENCES[task.id]!.wrong.length).toBeGreaterThan(0)
})

test('the model never gets the reference answer or the check', () => {
  for (const task of PROVEN_TASKS) {
    expect(Object.keys(task.files)).not.toContain('hidden-check.ts')
    expect(solve(task, REFERENCES[task.id]!)).not.toEqual(task.files)
  }
})

for (const task of PROVEN_TASKS) {
  test.concurrent(
    `${task.id}: the check rejects the start and wrong answers and accepts the reference`,
    async () => {
      const reference = REFERENCES[task.id]!
      const solved = solve(task, reference)
      const [onStart, onReference, onWrong] = await Promise.all([
        judgeInARow(task, task.files),
        judgeInARow(task, solved),
        Promise.all(
          reference.wrong.map(async ({ name, edits }) => ({
            name,
            ...(await judge(task, applyEdits(solved, edits))),
          })),
        ),
      ])
      if (process.env.SHOW_REASONS)
        console.log(
          onStart[0]?.reason,
          onWrong.map(({ name, reason }) => `${name}: ${reason}`),
        )
      expect(onReference.map(result => result.reason)).toEqual(
        Array(PROOFS_IN_A_ROW).fill(''),
      )
      expect(onStart.map(result => result.passed)).toEqual(
        Array(PROOFS_IN_A_ROW).fill(false),
      )
      expect(onWrong.filter(result => result.passed)).toEqual([])
    },
    TEST_TIMEOUT_MS,
  )
}
