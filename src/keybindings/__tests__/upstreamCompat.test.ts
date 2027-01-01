import { describe, expect, test } from 'bun:test'
import {
  findKeystrokeProblem,
  isKnownAction,
  toEffectiveUserBlocks,
} from '../upstreamCompat.js'
import { validateBindings } from '../validate.js'

describe('toEffectiveUserBlocks', () => {
  test('maps documented action and context names to the ccz names', () => {
    const blocks = toEffectiveUserBlocks([
      {
        context: 'Chat',
        bindings: {
          'ctrl+up': 'chat:increaseEffort',
          'ctrl+down': 'chat:decreaseEffort',
        },
      },
      {
        context: 'EffortSlider',
        bindings: { a: 'effortSlider:decreaseEffort' },
      },
    ])
    expect(blocks).toEqual([
      {
        context: 'Chat',
        bindings: {
          'ctrl+up': 'chat:effortUp',
          'ctrl+down': 'chat:effortDown',
        },
      },
      { context: 'EffortPanel', bindings: { a: 'effortPanel:decrease' } },
    ])
  })

  test('keeps null unbinds, command bindings and actions outside the schema list', () => {
    const bindings = {
      'ctrl+s': null,
      'meta+g': 'command:compact',
      'ctrl+u': 'scroll:halfPageUp',
    }
    expect(toEffectiveUserBlocks([{ context: 'Chat', bindings }])).toEqual([
      { context: 'Chat', bindings },
    ])
  })

  test('drops bindings with an unknown action, a misspelled modifier or a space next to plus', () => {
    const blocks = toEffectiveUserBlocks([
      {
        context: 'Chat',
        bindings: {
          'ctrl+k': 'chat:doesNotExist',
          'ctl+j': 'chat:submit',
          'ctrl + l': 'chat:submit',
          'control+x option+e': 'chat:externalEditor',
        },
      },
    ])
    expect(blocks[0]?.bindings).toEqual({
      'control+x option+e': 'chat:externalEditor',
    })
  })
})

describe('findKeystrokeProblem', () => {
  test('accepts modifier aliases in any order', () => {
    for (const key of ['command+k', 'win+opt+esc', 'k+ctrl', 'return', ' ']) {
      expect(findKeystrokeProblem(key)).toBeNull()
    }
  })

  test('names the misspelled modifier', () => {
    expect(findKeystrokeProblem('shfit+tab')?.message).toContain('"shfit"')
  })
})

describe('validateBindings', () => {
  test('warns about unknown actions, misspelled modifiers and spaces next to plus', () => {
    const userBlocks = [
      {
        context: 'Chat',
        bindings: {
          'ctrl+k': 'chat:doesNotExist',
          'ctl+j': 'chat:submit',
          'ctrl + l': 'chat:submit',
          'ctrl+up': 'chat:increaseEffort',
        },
      },
    ]
    const warnings = validateBindings(userBlocks, [])
    expect(warnings.map(warning => [warning.type, warning.key])).toEqual([
      ['invalid_action', 'ctrl+k'],
      ['parse_error', 'ctl+j'],
      ['parse_error', 'ctrl + l'],
    ])
  })

  test('accepts the documented EffortSlider context', () => {
    const warnings = validateBindings(
      [
        {
          context: 'EffortSlider',
          bindings: { a: 'effortSlider:increaseEffort' },
        },
      ],
      [],
    )
    expect(warnings).toEqual([])
  })
})

describe('isKnownAction', () => {
  test('knows every documented action that ccz handles', () => {
    for (const action of [
      'app:redraw',
      'chat:newline',
      'voice:pushToTalk',
      'select:accept',
      'modelPicker:increaseEffort',
      'scroll:fullPageDown',
      'selection:copy',
      'command:compact',
    ]) {
      expect(isKnownAction(action)).toBe(true)
    }
    expect(isKnownAction('chat:clearScreen')).toBe(false)
  })
})
