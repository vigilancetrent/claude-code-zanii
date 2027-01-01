import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resetSkillLearningConfig,
  setSkillLearningConfigForTest,
} from '../config.js'
import {
  approvePendingArtifact,
  listPendingArtifacts,
  loadInstincts,
  readObservations,
} from '../index.js'
import {
  resetRuntimeObserverForTest,
  runSkillLearningPostSampling,
} from '../runtimeObserver.js'

let root: string
let previousCwd: string
const originalEnv = { ...process.env }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-learning-runtime-'))
  previousCwd = process.cwd()
  process.chdir(root)
  process.env = { ...originalEnv }
  process.env.CLAUDE_SKILL_LEARNING_HOME = join(root, 'learning-home')
  process.env.CLAUDE_CONFIG_DIR = join(root, 'config')
  process.env.SKILL_LEARNING_ENABLED = '1'
  process.env.NODE_ENV = 'test'
  setSkillLearningConfigForTest({ minConfidence: 0.3, minClusterSize: 1 })
  resetRuntimeObserverForTest()
})

afterEach(() => {
  process.chdir(previousCwd)
  process.env = { ...originalEnv }
  resetSkillLearningConfig()
  rmSync(root, { recursive: true, force: true })
})

describe('runtimeObserver', () => {
  test('records and learns from post-sampling main-thread messages', async () => {
    await runSkillLearningPostSampling({
      querySource: 'repl_main_thread',
      messages: [
        {
          type: 'user',
          uuid: 'u1' as any,
          message: { role: 'user', content: '不要 mock，用 testing-library' },
        },
      ],
      systemPrompt: [] as any,
      userContext: {},
      systemContext: {},
      toolUseContext: { agentId: undefined } as any,
    })

    const observations = await readObservations({
      rootDir: process.env.CLAUDE_SKILL_LEARNING_HOME,
      project: {
        projectId: 'global',
        projectName: 'global',
        cwd: root,
        scope: 'global',
        source: 'global',
        storageDir: join(process.env.CLAUDE_SKILL_LEARNING_HOME!, 'global'),
      },
    })
    const instincts = await loadInstincts({
      rootDir: process.env.CLAUDE_SKILL_LEARNING_HOME,
      project: {
        projectId: 'global',
        projectName: 'global',
        cwd: root,
        scope: 'global',
        source: 'global',
        storageDir: join(process.env.CLAUDE_SKILL_LEARNING_HOME!, 'global'),
      },
    })

    expect(observations).toHaveLength(1)
    expect(instincts[0]?.action).toContain('testing-library')
  })

  test('skips subagent sessions', async () => {
    await runSkillLearningPostSampling({
      querySource: 'repl_main_thread',
      messages: [
        {
          type: 'user',
          uuid: 'u1' as any,
          message: { role: 'user', content: '不要 mock，用 testing-library' },
        },
      ],
      systemPrompt: [] as any,
      userContext: {},
      systemContext: {},
      toolUseContext: { agentId: 'agent-1' } as any,
    })

    const observations = await readObservations({
      rootDir: process.env.CLAUDE_SKILL_LEARNING_HOME,
    })
    expect(observations).toEqual([])
  })

  test('queues an auto-evolved skill for review instead of activating it', async () => {
    await runSkillLearningPostSampling({
      querySource: 'repl_main_thread',
      messages: [
        {
          type: 'user',
          uuid: 'u1' as any,
          message: { role: 'user', content: '不要 mock，用 testing-library' },
        },
        {
          type: 'user',
          uuid: 'u2' as any,
          message: { role: 'user', content: '不要 mock，用 testing-library' },
        },
        {
          type: 'user',
          uuid: 'u3' as any,
          message: { role: 'user', content: '不要 mock，用 testing-library' },
        },
      ],
      systemPrompt: [] as any,
      userContext: {},
      systemContext: {},
      toolUseContext: { agentId: undefined } as any,
    })

    const skillName = 'testing-choosing-between-mock-testing-library'
    const skillFile = join(root, '.claude', 'skills', skillName, 'SKILL.md')
    expect(existsSync(skillFile)).toBe(false)
    expect(existsSync(join(root, '.claude', 'commands'))).toBe(false)
    expect(existsSync(join(root, '.claude', 'agents'))).toBe(false)

    const pending = await listPendingArtifacts()
    expect(pending.map(item => item.id)).toContain(`skill-${skillName}`)

    const approved = await approvePendingArtifact(`skill-${skillName}`)
    expect(approved.ok).toBe(true)
    expect(existsSync(skillFile)).toBe(true)
  })
})
