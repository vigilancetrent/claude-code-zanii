import { describe, expect, test } from 'bun:test'
import type { Message } from '../../types/message.js'
import {
  createTurnGuards,
  type FinishedCall,
  MAX_OPEN_TASK_REMINDERS,
} from '../turnGuards.js'

const call = (over: Partial<FinishedCall> = {}): FinishedCall => ({
  id: 'x',
  name: 'Grep',
  input: { pattern: 'a' },
  result: 'none',
  madeProgress: false,
  ...over,
})
const reply = (text: string) =>
  [
    { type: 'assistant', message: { content: [{ type: 'text', text }] } },
  ] as unknown as Message[]

describe('repeated calls', () => {
  test('warns at 3, gives a last chance at 5 and stops at 6', () => {
    const guards = createTurnGuards()
    const actions = Array.from(
      { length: 6 },
      () => guards.recordCalls([call()]).action,
    )
    expect(actions).toEqual([
      'none',
      'none',
      'warn',
      'warn',
      'last_chance',
      'stop',
    ])
  })

  test('the same call with a new result is not a repeat', () => {
    const guards = createTurnGuards()
    for (let i = 0; i < 10; i++)
      expect(guards.recordCalls([call({ result: `found ${i}` })]).action).toBe(
        'none',
      )
  })

  test('running the tests again after each edit is not a repeat', () => {
    const guards = createTurnGuards()
    for (let i = 0; i < 10; i++) {
      guards.recordCalls([
        call({
          name: 'Edit',
          input: { n: i },
          result: 'ok',
          madeProgress: true,
        }),
      ])
      expect(
        guards.recordCalls([call({ name: 'Bash', result: '1 fail' })]).action,
      ).toBe('none')
    }
  })

  test('a repeated command that changes nothing new is still caught', () => {
    const guards = createTurnGuards()
    const bash = call({ name: 'Bash', madeProgress: true })
    const actions = Array.from(
      { length: 4 },
      (_, i) =>
        guards.recordCalls([{ ...bash, result: `done in ${i}.2ms` }]).action,
    )
    expect(actions).toEqual(['none', 'none', 'warn', 'warn'])
  })

  test('identical calls in one batch count once and waiting is allowed', () => {
    const guards = createTurnGuards()
    expect(guards.recordCalls([call(), call(), call()]).count).toBe(1)
    for (let i = 0; i < 9; i++)
      expect(guards.recordCalls([call({ name: 'TaskOutput' })]).count).toBe(0)
  })
})

describe('finishing early', () => {
  test('an empty reply after tools is retried once', () => {
    const guards = createTurnGuards()
    expect(guards.emptyReplyReminder(reply(''))).toBeUndefined()
    guards.recordCalls([call()])
    expect(guards.emptyReplyReminder(reply('done'))).toBeUndefined()
    expect(guards.emptyReplyReminder(reply('  '))).toContain('empty')
    expect(guards.emptyReplyReminder(reply(''))).toBeUndefined()
  })

  test('a tool that already answered the user needs no text', () => {
    const guards = createTurnGuards()
    guards.recordCalls([call({ name: 'StructuredOutput' })])
    expect(guards.emptyReplyReminder(reply(''))).toBeUndefined()
  })

  test('open tasks are pointed out, but not to a model that insists or asks', () => {
    const guards = createTurnGuards()
    expect(guards.openTaskReminder(reply('Which one?'), ['a'])).toBeUndefined()
    expect(guards.openTaskReminder(reply('done'), [])).toBeUndefined()
    expect(guards.openTaskReminder(reply('done'), ['#2 docs'])).toContain(
      '- #2 docs',
    )
    expect(guards.openTaskReminder(reply('blocked'), ['a'])).toBeUndefined()
    for (let i = 1; i < MAX_OPEN_TASK_REMINDERS; i++) {
      guards.recordCalls([call()])
      expect(guards.openTaskReminder(reply('done'), ['a'])).toBeDefined()
    }
    guards.recordCalls([call()])
    expect(guards.openTaskReminder(reply('done'), ['a'])).toBeUndefined()
  })
})

describe('a tool that cannot work now', () => {
  const failing = (result: string) =>
    call({ name: 'WebFetch', result, failed: true })

  test('is pointed out after three failures the model cannot fix', () => {
    const guards = createTurnGuards()
    const seen = Array.from({ length: 4 }, (_, i) =>
      Boolean(guards.stalledToolReminder([failing(`401 unauthorized ${i}`)])),
    )
    expect(seen).toEqual([false, false, true, false])
  })

  test('a success or an ordinary error starts the count again', () => {
    const guards = createTurnGuards()
    guards.stalledToolReminder([failing('ECONNREFUSED'), failing('ENOTFOUND')])
    guards.stalledToolReminder([failing('2 tests failed')])
    expect(guards.stalledToolReminder([failing('ENOTFOUND')])).toBeUndefined()
  })
})

describe('long jobs and lost calls', () => {
  test('the request is repeated after 30 steps and then every 40', () => {
    const guards = createTurnGuards()
    const due: number[] = []
    for (let i = 1; i <= 75; i++) {
      guards.recordCalls([call({ result: String(i) })])
      if (guards.longJobReminder('build it')) due.push(i)
    }
    expect(due).toEqual([30, 70])
  })

  test('the final check comes once, and only after real work', () => {
    const guards = createTurnGuards()
    expect(guards.finalCheckReminder(reply('done'), 'build it')).toBeUndefined()
    for (let i = 0; i < 12; i++) guards.recordCalls([call({ result: `${i}` })])
    expect(guards.finalCheckReminder(reply('done'), 'build it')).toContain(
      'build it',
    )
    expect(guards.finalCheckReminder(reply('done'), 'build it')).toBeUndefined()
  })

  test('a reply that announces a call without one is asked again', () => {
    const guards = createTurnGuards()
    const lost = [
      {
        type: 'assistant',
        message: {
          stop_reason: 'tool_use',
          content: [{ type: 'text', text: 'Reading the file.' }],
        },
      },
    ] as unknown as Message[]
    expect(guards.emptyReplyReminder(lost)).toContain('no tool call arrived')
    expect(guards.emptyReplyReminder(lost)).toBeDefined()
    expect(guards.emptyReplyReminder(lost)).toBeUndefined()
  })
})
