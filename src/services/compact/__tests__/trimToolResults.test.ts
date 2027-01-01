import { describe, expect, test } from 'bun:test'
import { PERSISTED_OUTPUT_TAG } from '../../../constants/toolLimits.js'
import type { Message } from '../../../types/message.js'
import {
  planOverflowRecovery,
  TRIM_HEAD_CHARS,
  TRIM_MARKER_PREFIX,
  TRIM_TAIL_CHARS,
  TRIM_TOOL_RESULT_BUDGET_CHARS,
  trimMarkerLine,
  trimOversizedToolResults,
} from '../trimToolResults.js'

const LARGE_CHARS = TRIM_TOOL_RESULT_BUDGET_CHARS * 3

function assistant(text: string): Message {
  return {
    type: 'assistant',
    uuid: `assistant-${text}`,
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  } as unknown as Message
}

function toolResult(id: string, content: unknown): Message {
  return {
    type: 'user',
    uuid: `user-${id}`,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content }],
    },
  } as unknown as Message
}

function resultContent(message: Message): unknown {
  const blocks = message.message?.content as Array<{ content: unknown }>
  return blocks[0]!.content
}

function conversation(oldContent: unknown): Message[] {
  return [
    toolResult('old', oldContent),
    assistant('next step'),
    toolResult('latest', 'y'.repeat(LARGE_CHARS)),
  ]
}

describe('trimOversizedToolResults', () => {
  test('cuts a large result to head, marker and tail', () => {
    const original = `${'a'.repeat(LARGE_CHARS / 2)}${'b'.repeat(LARGE_CHARS / 2)}`
    const outcome = trimOversizedToolResults(conversation(original))
    const removed = LARGE_CHARS - TRIM_HEAD_CHARS - TRIM_TAIL_CHARS
    expect(resultContent(outcome.messages[0]!)).toBe(
      `${'a'.repeat(TRIM_HEAD_CHARS)}\n${trimMarkerLine(removed)}\n${'b'.repeat(TRIM_TAIL_CHARS)}`,
    )
    expect(outcome.trimmedResults).toBe(1)
    expect(outcome.removedChars).toBe(removed)
  })

  test('leaves results within the budget untouched', () => {
    const messages = conversation('s'.repeat(TRIM_TOOL_RESULT_BUDGET_CHARS))
    const outcome = trimOversizedToolResults(messages)
    expect(outcome.trimmedResults).toBe(0)
    expect(outcome.messages[0]).toBe(messages[0]!)
  })

  test('leaves the results after the last assistant turn whole', () => {
    const messages = conversation('short')
    const outcome = trimOversizedToolResults(messages)
    expect(outcome.trimmedResults).toBe(0)
    expect(outcome.messages[2]).toBe(messages[2]!)
  })

  test('leaves image blocks untouched and trims text beside them', () => {
    const image = {
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/png',
        data: 'i'.repeat(LARGE_CHARS),
      },
    }
    const messages = conversation([
      image,
      { type: 'text', text: 't'.repeat(LARGE_CHARS) },
    ])
    const outcome = trimOversizedToolResults(messages)
    const blocks = resultContent(outcome.messages[0]!) as Array<
      Record<string, unknown>
    >
    expect(blocks[0]).toBe(image)
    expect(String(blocks[1]!.text)).toContain(TRIM_MARKER_PREFIX)
    expect(outcome.trimmedResults).toBe(1)
  })

  test('leaves a persisted-output note untouched', () => {
    const note = `${PERSISTED_OUTPUT_TAG}\n${'p'.repeat(LARGE_CHARS)}`
    const outcome = trimOversizedToolResults(conversation(note))
    expect(outcome.trimmedResults).toBe(0)
    expect(resultContent(outcome.messages[0]!)).toBe(note)
  })

  test('leaves user text and assistant messages untouched', () => {
    const userText = {
      type: 'user',
      uuid: 'user-text',
      message: {
        role: 'user',
        content: [{ type: 'text', text: 'u'.repeat(LARGE_CHARS) }],
      },
    } as unknown as Message
    const longAssistant = assistant('z'.repeat(LARGE_CHARS))
    const messages = [userText, longAssistant, assistant('end')]
    const outcome = trimOversizedToolResults(messages)
    expect(outcome.trimmedResults).toBe(0)
    expect(outcome.messages).toEqual(messages)
  })

  test('does not mutate the input list or its messages', () => {
    const messages = conversation('m'.repeat(LARGE_CHARS))
    const snapshot = JSON.stringify(messages)
    const outcome = trimOversizedToolResults(messages)
    expect(JSON.stringify(messages)).toBe(snapshot)
    expect(outcome.messages).not.toBe(messages)
    expect(outcome.messages[0]).not.toBe(messages[0]!)
    expect(outcome.messages[1]).toBe(messages[1]!)
  })

  test('cuts on a nearby line boundary instead of splitting a line', () => {
    const line = `${'x'.repeat(79)}\n`
    const original = line.repeat(LARGE_CHARS / line.length)
    const outcome = trimOversizedToolResults(conversation(original))
    const trimmed = resultContent(outcome.messages[0]!) as string
    const lines = trimmed.split('\n')
    const markerIndex = lines.findIndex(text =>
      text.startsWith(TRIM_MARKER_PREFIX),
    )
    expect(markerIndex).toBeGreaterThan(0)
    const keptLines = lines.filter(
      (text, index) => index !== markerIndex && text !== '',
    )
    expect(keptLines.every(text => text === 'x'.repeat(79))).toBe(true)
  })

  test('does not trim an already trimmed result again', () => {
    const once = trimOversizedToolResults(
      conversation('r'.repeat(LARGE_CHARS)),
      1,
    )
    const twice = trimOversizedToolResults(once.messages, 1)
    expect(once.trimmedResults).toBe(1)
    expect(twice.trimmedResults).toBe(0)
  })
})

describe('planOverflowRecovery', () => {
  const messages = conversation('o'.repeat(LARGE_CHARS))

  test('goes to compaction when the switch is off', () => {
    expect(
      planOverflowRecovery({
        switchOn: false,
        alreadyRetried: false,
        messages,
      }),
    ).toEqual({ step: 'compact' })
  })

  test('goes to compaction when the trimmed retry was already rejected', () => {
    expect(
      planOverflowRecovery({ switchOn: true, alreadyRetried: true, messages }),
    ).toEqual({ step: 'compact' })
  })

  test('goes to compaction when there is nothing to trim', () => {
    expect(
      planOverflowRecovery({
        switchOn: true,
        alreadyRetried: false,
        messages: conversation('short'),
      }),
    ).toEqual({ step: 'compact' })
  })

  test('trims and retries when the switch is on and a result is oversized', () => {
    const plan = planOverflowRecovery({
      switchOn: true,
      alreadyRetried: false,
      messages,
    })
    expect(plan.step).toBe('trim_and_retry')
    if (plan.step !== 'trim_and_retry') return
    expect(plan.trimmedResults).toBe(1)
    expect(plan.removedChars).toBe(
      LARGE_CHARS - TRIM_HEAD_CHARS - TRIM_TAIL_CHARS,
    )
  })
})
