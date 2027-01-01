import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  emptyModelProfile,
  readModelProfile,
  updateModelProfile,
} from '../../../utils/model/modelProfile.js'
import {
  applyChosenChange,
  createProbeSender,
  formatModelProfile,
  formatProbeResults,
  parseChosenAssignments,
  probeAndRecord,
} from '../modelProfile.js'

const FAKE_KEY = 'sk-fake-secret-12345'
const target = { server: 'http://host:8140/v1', model: 'muse' }
const directory = mkdtempSync(join(tmpdir(), 'model-profile-handler-'))

afterAll(() => rmSync(directory, { recursive: true, force: true }))

describe('parseChosenAssignments', () => {
  test('reads prompt and checks', () => {
    expect(
      parseChosenAssignments(['prompt=lean', 'checks=evidence,intentNudge']),
    ).toEqual({
      promptStyle: 'lean',
      completionChecks: ['evidence', 'intentNudge'],
    })
    expect(parseChosenAssignments(['prompt=auto', 'checks=none'])).toEqual({
      promptStyle: null,
      completionChecks: null,
    })
  })

  test('refuses anything else', () => {
    for (const bad of [
      [],
      ['prompt=tiny'],
      ['checks=all'],
      ['checks='],
      ['apiKey=x'],
      ['prompt'],
    ])
      expect(() => parseChosenAssignments(bad)).toThrow()
  })
})

describe('applyChosenChange', () => {
  test('sets one part and leaves the other, and auto clears', () => {
    const lean = applyChosenChange(emptyModelProfile(target), {
      promptStyle: 'lean',
    })
    const withChecks = applyChosenChange(lean, {
      completionChecks: ['evidence'],
    })
    expect(withChecks.chosen).toEqual({
      promptStyle: 'lean',
      completionChecks: ['evidence'],
    })
    expect(applyChosenChange(withChecks, { promptStyle: null }).chosen).toEqual(
      {
        completionChecks: ['evidence'],
      },
    )
  })
})

describe('probeAndRecord', () => {
  test('saves what was observed, keeps what was chosen, and writes no key', async () => {
    updateModelProfile(directory, target, profile => ({
      ...profile,
      chosen: { promptStyle: 'lean' },
    }))
    let authorization: string | null = null
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (_address: unknown, init?: RequestInit) => {
      authorization = new Headers(init?.headers).get('Authorization')
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'ready' } }] }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    try {
      const { results, path, profile } = await probeAndRecord({
        target,
        send: createProbeSender(`${target.server}/`, FAKE_KEY),
        directory,
        declared: { contextWindow: 1048576 },
      })
      expect(authorization as string | null).toBe(`Bearer ${FAKE_KEY}`)
      expect(profile.chosen.promptStyle).toBe('lean')
      expect(profile.declared.contextWindow).toBe(1048576)
      expect(
        readModelProfile(directory, target)?.observed.nativeToolCall?.answer,
      ).toBe('no')
      const printed = [
        ...formatProbeResults(results),
        ...formatModelProfile({ path, profile }),
        JSON.stringify({ path, results, profile }),
      ].join('\n')
      expect(printed).not.toContain(FAKE_KEY)
      for (const name of readdirSync(directory))
        expect(readFileSync(join(directory, name), 'utf-8')).not.toContain(
          FAKE_KEY,
        )
    } finally {
      globalThis.fetch = realFetch
    }
  })
})

describe('formatModelProfile', () => {
  test('says in one line when there is no profile', () => {
    const lines = formatModelProfile({ path: '/x/y.json' })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('ccz probe-model')
    expect(formatModelProfile(null)).toHaveLength(1)
  })

  test('shows the four parts', () => {
    const text = formatModelProfile({
      path: '/x/y.json',
      profile: {
        ...emptyModelProfile(target),
        declared: { contextWindow: 32768 },
        observed: {
          nativeToolCall: {
            answer: 'yes',
            probedAt: '2027-01-02T00:00:00.000Z',
          },
          firstRequestSeconds: {
            seconds: null,
            probedAt: '2027-01-02T00:00:00.000Z',
          },
        },
        measured: [
          {
            taskSet: 'hard-practice',
            passes: 4,
            runs: 6,
            passRate: 4 / 6,
            build: '2.14.47',
            measuredAt: '2027-01-02T00:00:00.000Z',
          },
        ],
        chosen: { promptStyle: 'lean', completionChecks: ['evidence'] },
      },
    }).join('\n')
    expect(text).toContain('context window 32768 tokens')
    expect(text).toContain('Returns a native tool call: yes')
    expect(text).toContain('First short request: unknown')
    expect(text).toContain('hard-practice: 4 of 6 passed (67%)')
    expect(text).toContain('prompt style lean, completion checks evidence')
  })
})
