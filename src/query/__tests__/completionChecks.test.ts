import { afterEach, describe, expect, test } from 'bun:test'
import type { Message } from '../../types/message.js'
import { buildTurnRecord } from '../../utils/turnRecord.js'
import {
  announcesAction,
  type CompletionSwitches,
  completionReminder,
  evidenceReminderFor,
  INTENT_NUDGE_REMINDER,
  readCompletionSwitches,
  withProfileChecks,
  type TurnEnd,
} from '../completionChecks.js'
import { createTurnGuards, type FinishedCall } from '../turnGuards.js'

const ALL_OFF: CompletionSwitches = {
  evidence: false,
  intentNudge: false,
  finalCheck: false,
}
const ALL_ON: CompletionSwitches = {
  evidence: true,
  intentNudge: true,
  finalCheck: true,
}
const REQUEST = 'Fix the parser'
const ROUNDS_BEFORE_FINAL_CHECK = 12

const prompt = { type: 'user', message: { content: REQUEST } }
const use = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name, input }] },
})
const result = (id: string, isError = false) => ({
  type: 'user',
  toolUseResult: {},
  message: {
    content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }],
  },
})
const edit = (id: string) => use(id, 'Edit', { file_path: 'src/parser.ts' })
const bash = (id: string, command: string) => use(id, 'Bash', { command })
const say = (text: string) => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text }] },
})
const asMessages = (messages: unknown[]) => messages as Message[]

const FAILED_CHECK_AFTER_EDIT = [
  prompt,
  edit('1'),
  result('1'),
  bash('2', 'bun test'),
  result('2', true),
]
const EDIT_AFTER_PASSED_CHECK = [
  prompt,
  bash('1', 'bun test'),
  result('1'),
  edit('2'),
  result('2'),
]
const EDIT_WITHOUT_ANY_CHECK = [
  prompt,
  edit('1'),
  result('1'),
  bash('2', 'ls src'),
  result('2'),
]
const PASSED_CHECK_AFTER_EDIT = [
  prompt,
  edit('1'),
  result('1'),
  bash('2', 'bun test'),
  result('2'),
]

function turnEnd(history: unknown[], replyText: string): TurnEnd {
  const reply = asMessages([say(replyText)])
  return {
    reply,
    turnMessages: [...asMessages(history), ...reply],
    request: REQUEST,
    isMainAgent: true,
    cancelled: false,
  }
}

function guardsAfterLongWork() {
  const guards = createTurnGuards()
  const call: FinishedCall = {
    id: 'x',
    name: 'Grep',
    input: {},
    result: 'none',
    madeProgress: true,
  }
  for (let round = 0; round < ROUNDS_BEFORE_FINAL_CHECK; round++)
    guards.recordCalls([{ ...call, result: String(round) }])
  return guards
}

const evidenceText = (history: unknown[]) =>
  evidenceReminderFor(buildTurnRecord(asMessages(history), ''))

describe('evidenceReminderFor', () => {
  test('names the check command that failed after an edit', () => {
    const reminder = evidenceText(FAILED_CHECK_AFTER_EDIT)
    expect(reminder).toContain('`bun test`')
    expect(reminder).toContain('failed')
  })

  test('says the last edits were not checked when an edit follows a passed check', () => {
    const reminder = evidenceText(EDIT_AFTER_PASSED_CHECK)
    expect(reminder).toContain('were not checked')
    expect(reminder).toContain('`bun test`')
  })

  test('stays silent when no check command ran at all', () => {
    expect(evidenceText(EDIT_WITHOUT_ANY_CHECK)).toBeUndefined()
  })

  test('stays silent when the check passed after the last edit', () => {
    expect(evidenceText(PASSED_CHECK_AFTER_EDIT)).toBeUndefined()
  })

  test('stays silent when a check failed but no file was changed', () => {
    expect(
      evidenceText([prompt, bash('1', 'bun test'), result('1', true)]),
    ).toBeUndefined()
  })

  test('stays silent when the exit status of the earlier check was hidden', () => {
    expect(
      evidenceText([
        prompt,
        bash('1', 'bun test | tail -5'),
        result('1'),
        edit('2'),
        result('2'),
      ]),
    ).toBeUndefined()
  })

  test('stays silent when nothing happened in the turn', () => {
    expect(evidenceReminderFor(null)).toBeUndefined()
  })
})

describe('announcesAction', () => {
  test.each([
    'I will now edit the file.',
    "The cause is clear. I'll now update the parser",
    'Let me run the tests.',
    'Found it.\n\nNext, I will fix the import.',
    "Now I'll apply the change:",
    'I am going to rewrite the loop.',
    'The tests fail. **Let me fix that.**',
  ])('true for %p', text => {
    expect(announcesAction(text)).toBe(true)
  })

  test.each([
    '',
    'I will now summarise what changed: the parser accepts quoted fields and two tests cover it.',
    'I will now summarise what changed:\n\n- The parser accepts quoted fields.\n- Two tests cover it.',
    'Let me run the tests. All 12 passed and the work is done.',
    'Shall I go on? Let me run the tests next?',
    'Do you want me to edit the file?',
    'The change is done. Let me know if you want anything else.',
    'All done. I am going to leave the config as it is.',
    'The parser is fixed and the tests pass.',
    'I will keep the old name, as you asked.',
  ])('false for %p', text => {
    expect(announcesAction(text)).toBe(false)
  })
})

describe('intentNudgeReminder', () => {
  test('fires once per turn', () => {
    const guards = createTurnGuards()
    const reply = asMessages([say('Let me run the tests.')])
    expect(guards.intentNudgeReminder(reply)).toBe(INTENT_NUDGE_REMINDER)
    expect(guards.intentNudgeReminder(reply)).toBeUndefined()
  })

  test('stays silent when the reply also calls a tool', () => {
    const guards = createTurnGuards()
    const reply = asMessages([
      say('Let me run the tests.'),
      bash('1', 'bun test'),
    ])
    expect(guards.intentNudgeReminder(reply)).toBeUndefined()
  })
})

describe('evidenceReminder', () => {
  test('fires once per turn', () => {
    const guards = createTurnGuards()
    const messages = asMessages(FAILED_CHECK_AFTER_EDIT)
    expect(guards.evidenceReminder(messages)).toContain('`bun test`')
    expect(guards.evidenceReminder(messages)).toBeUndefined()
  })

  test('looks only at the work after the last user prompt', () => {
    const guards = createTurnGuards()
    const messages = asMessages([
      ...FAILED_CHECK_AFTER_EDIT,
      say('It still fails.'),
      prompt,
      say('Nothing to do.'),
    ])
    expect(guards.evidenceReminder(messages)).toBeUndefined()
  })
})

describe('completionReminder', () => {
  const everythingFires = () =>
    turnEnd(FAILED_CHECK_AFTER_EDIT, 'Let me fix the test.')

  test('gives nothing when every switch is off', () => {
    expect(
      completionReminder(guardsAfterLongWork(), everythingFires(), ALL_OFF),
    ).toBeUndefined()
  })

  test.each([
    ['evidence', 'evidence_check'],
    ['intentNudge', 'intent_nudge'],
    ['finalCheck', 'final_check'],
  ] as const)('only %s on gives only %s', (name, event) => {
    const reminder = completionReminder(
      guardsAfterLongWork(),
      everythingFires(),
      { ...ALL_OFF, [name]: true },
    )
    expect(reminder?.event).toBe(event)
  })

  test('gives one reminder per turn end, in the order evidence, intent, final check', () => {
    const guards = guardsAfterLongWork()
    const events = Array.from(
      { length: 4 },
      () => completionReminder(guards, everythingFires(), ALL_ON)?.event,
    )
    expect(events).toEqual([
      'evidence_check',
      'intent_nudge',
      'final_check',
      undefined,
    ])
  })

  test('gives nothing after the user cancelled, and uses up no reminder', () => {
    const guards = guardsAfterLongWork()
    const cancelled = { ...everythingFires(), cancelled: true }
    expect(completionReminder(guards, cancelled, ALL_ON)).toBeUndefined()
    expect(completionReminder(guards, everythingFires(), ALL_ON)?.event).toBe(
      'evidence_check',
    )
  })

  test('never gives the evidence reminder to a helper agent', () => {
    const helper = {
      ...turnEnd(FAILED_CHECK_AFTER_EDIT, 'It fails.'),
      isMainAgent: false,
    }
    expect(
      completionReminder(createTurnGuards(), helper, {
        ...ALL_OFF,
        evidence: true,
      }),
    ).toBeUndefined()
  })

  test('evidence stays silent when no check command ran', () => {
    expect(
      completionReminder(
        createTurnGuards(),
        turnEnd(EDIT_WITHOUT_ANY_CHECK, 'Done.'),
        { ...ALL_OFF, evidence: true },
      ),
    ).toBeUndefined()
  })
})

describe('readCompletionSwitches', () => {
  const NAMES = [
    'CCZ_MAIN_EVIDENCE_CHECK',
    'CCZ_INTENT_NUDGE',
    'CCZ_FINAL_CHECK',
  ] as const
  const saved = NAMES.map(name => process.env[name])

  afterEach(() => {
    NAMES.forEach((name, index) => {
      if (saved[index] === undefined) delete process.env[name]
      else process.env[name] = saved[index]
    })
  })

  test('each environment variable turns its own switch on', () => {
    for (const name of NAMES) process.env[name] = '1'
    expect(readCompletionSwitches()).toEqual(ALL_ON)
  })
})

describe('withProfileChecks', () => {
  test('no chosen checks changes nothing', () => {
    expect(withProfileChecks(ALL_OFF, undefined)).toEqual(ALL_OFF)
    expect(withProfileChecks(ALL_OFF, undefined, [])).toEqual(ALL_OFF)
    expect(withProfileChecks(ALL_ON, undefined, [])).toEqual(ALL_ON)
  })

  test('a chosen check counts as switched on', () => {
    expect(
      withProfileChecks(ALL_OFF, undefined, ['evidence', 'intentNudge']),
    ).toEqual({ ...ALL_OFF, evidence: true, intentNudge: true })
  })

  test('a setting that switches a check off wins over the profile', () => {
    expect(
      withProfileChecks(ALL_OFF, { evidence: false }, [
        'evidence',
        'finalCheck',
      ]),
    ).toEqual({ ...ALL_OFF, finalCheck: true })
  })

  test('a switch that is already on stays on', () => {
    expect(
      withProfileChecks(
        { ...ALL_OFF, evidence: true },
        { evidence: false },
        [],
      ),
    ).toEqual({ ...ALL_OFF, evidence: true })
  })
})
