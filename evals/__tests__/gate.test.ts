import { expect, test } from 'bun:test'
import { compareRuns } from '../compare'
import { applyNoteEdits, isBetter } from '../gate'

const NOTES = '# Notes\n- Read first.\n- Stop when done.\n'

test('only a real improvement is kept', () => {
  const best = { passed: 8, total: 10, seconds: 100 }
  expect(isBetter({ ...best, passed: 9, seconds: 300 }, best)).toBe(true)
  expect(isBetter({ ...best, passed: 7, seconds: 10 }, best)).toBe(false)
  expect(isBetter({ ...best, seconds: 95 }, best)).toBe(false)
  expect(isBetter({ ...best, seconds: 90 }, best)).toBe(true)
  expect(isBetter({ passed: 9, total: 9, seconds: 1 }, best)).toBe(false)
})

test('edits change whole rules and stay in the size limit', () => {
  expect(
    applyNoteEdits(
      NOTES,
      [
        { op: 'delete', find: 'Read first.' },
        { op: 'replace', find: '- Stop when done.', text: 'Stop at $& once.' },
        { op: 'add', text: '- Run the code.' },
      ],
      500,
    ),
  ).toBe('# Notes\n- Stop at $& once.\n- Run the code.\n')
  expect(applyNoteEdits(NOTES, [], 500)).toBeUndefined()
  expect(
    applyNoteEdits(NOTES, [{ op: 'delete', find: 'nothing' }], 500),
  ).toBeUndefined()
  expect(
    applyNoteEdits(NOTES, [{ op: 'add', text: 'x'.repeat(600) }], 500),
  ).toBeUndefined()
})

test('runs are compared on the tasks they share', () => {
  const result = (id: string, passed: boolean, seconds: number) => ({
    id,
    passed,
    seconds,
    outputTokens: 0,
  })
  const table = compareRuns([
    { label: 'old', results: [result('a', true, 10), result('b', true, 5)] },
    { label: 'new', results: [result('a', false, 4), result('a', true, 8)] },
  ])
  expect(table).toContain('| a | 1/1, 10s | 1/2, 8s |')
  expect(table).not.toContain('| b |')
})
