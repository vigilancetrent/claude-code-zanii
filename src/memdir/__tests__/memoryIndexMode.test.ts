import { describe, expect, test } from 'bun:test'
import {
  filterInjectedMemoryFiles,
  getClaudeMds,
  type MemoryFileInfo,
} from '../../utils/claudemd'
import type { APIProvider } from '../../utils/model/providers'
import {
  chooseIndexInUserContext,
  chooseMemorySelector,
  providerUsesMemorySelector,
} from '../memoryIndexMode'
import { parseSelectedMemories } from '../selectorReply'

const CLAUDE_PROVIDERS: APIProvider[] = [
  'firstParty',
  'bedrock',
  'vertex',
  'foundry',
]
const OPEN_PROVIDERS: APIProvider[] = ['openai', 'gemini', 'grok']

describe('providerUsesMemorySelector', () => {
  test('keeps the selector for Claude providers', () => {
    for (const provider of CLAUDE_PROVIDERS) {
      expect(providerUsesMemorySelector(provider)).toBe(true)
    }
  })

  test('gives every other provider the index directly', () => {
    for (const provider of OPEN_PROVIDERS) {
      expect(providerUsesMemorySelector(provider)).toBe(false)
    }
  })
})

describe('chooseMemorySelector', () => {
  test('never runs the selector when the flag is off', () => {
    expect(
      chooseMemorySelector({ selectorFlag: false, provider: 'firstParty' }),
    ).toBe(false)
  })

  test('never runs the selector for an OpenAI-style provider', () => {
    expect(
      chooseMemorySelector({ selectorFlag: true, provider: 'openai' }),
    ).toBe(false)
  })

  test('runs the selector for a Claude provider when the flag is on', () => {
    expect(
      chooseMemorySelector({ selectorFlag: true, provider: 'bedrock' }),
    ).toBe(true)
  })
})

describe('chooseIndexInUserContext', () => {
  test('keeps the index out of context for Claude providers', () => {
    expect(
      chooseIndexInUserContext({
        selectorFlag: true,
        provider: 'firstParty',
        leanPrompt: false,
      }),
    ).toBe(false)
  })

  test('puts the index in context for an open provider in full prompt mode', () => {
    expect(
      chooseIndexInUserContext({
        selectorFlag: true,
        provider: 'openai',
        leanPrompt: false,
      }),
    ).toBe(true)
  })

  test('does not repeat the index that the lean prompt already carries', () => {
    expect(
      chooseIndexInUserContext({
        selectorFlag: true,
        provider: 'openai',
        leanPrompt: true,
      }),
    ).toBe(false)
  })

  test('puts the index in context whenever the flag is off', () => {
    expect(
      chooseIndexInUserContext({
        selectorFlag: false,
        provider: 'firstParty',
        leanPrompt: false,
      }),
    ).toBe(true)
  })
})

describe('memory index in the prompt input', () => {
  const memoryIndex: MemoryFileInfo = {
    path: '/home/user/memory/MEMORY.md',
    type: 'AutoMem',
    content: '- [Deploy rule](deploy_rule.md) — never deploy on Friday',
  }
  const projectFile: MemoryFileInfo = {
    path: '/project/CLAUDE.md',
    type: 'Project',
    content: 'project rules',
  }

  test('a relevant memory reaches the prompt input for an OpenAI-style provider', () => {
    const keepIndex = chooseIndexInUserContext({
      selectorFlag: true,
      provider: 'openai',
      leanPrompt: false,
    })
    const promptInput = getClaudeMds(
      filterInjectedMemoryFiles([projectFile, memoryIndex], keepIndex),
    )
    expect(promptInput).toContain('never deploy on Friday')
  })

  test('a Claude provider still gets no index in the prompt input', () => {
    const keepIndex = chooseIndexInUserContext({
      selectorFlag: true,
      provider: 'firstParty',
      leanPrompt: false,
    })
    const promptInput = getClaudeMds(
      filterInjectedMemoryFiles([projectFile, memoryIndex], keepIndex),
    )
    expect(promptInput).not.toContain('never deploy on Friday')
    expect(promptInput).toContain('project rules')
  })
})

describe('parseSelectedMemories', () => {
  test('reads the selected file names', () => {
    expect(
      parseSelectedMemories('{"selected_memories":["a.md","b.md"]}'),
    ).toEqual(['a.md', 'b.md'])
  })

  test('returns null for text that is not JSON', () => {
    expect(parseSelectedMemories('I would pick a.md')).toBeNull()
  })

  test('returns null when the list is missing', () => {
    expect(parseSelectedMemories('{"files":["a.md"]}')).toBeNull()
    expect(parseSelectedMemories('null')).toBeNull()
  })

  test('drops entries that are not strings', () => {
    expect(parseSelectedMemories('{"selected_memories":["a.md",3]}')).toEqual([
      'a.md',
    ])
  })
})
