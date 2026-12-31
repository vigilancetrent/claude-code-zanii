import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getSystemPrompt } from '../../src/constants/prompts.ts'
import { getEmptyToolPermissionContext } from '../../src/Tool.ts'
import { getTools } from '../../src/tools.ts'
import {
  resetConductorSessionForTests,
  startConductorSession,
} from '../../src/conductor/session.ts'

const AGENT_PROMPT = 'You are Reviewer, a Zanii Conductor agent.'
const folders: string[] = []
process.env.ANTHROPIC_API_KEY ??= 'test-placeholder-key'
;(globalThis as unknown as { MACRO: Record<string, string> }).MACRO ??= {
  VERSION: 'test',
  ISSUES_EXPLAINER: 'report issues',
  PACKAGE_URL: 'ccz',
  FEEDBACK_CHANNEL: 'issues',
  BUILD_TIME: '',
  README_URL: '',
  NATIVE_PACKAGE_URL: '',
  VERSION_CHANGELOG: '',
}

function toolNames(): string[] {
  return getTools(getEmptyToolPermissionContext()).map(tool => tool.name)
}

async function promptText(): Promise<string> {
  return (
    await getSystemPrompt(getTools(getEmptyToolPermissionContext()), 'qwen4')
  ).join('\n')
}

async function startJob(): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'ccz-switch-'))
  folders.push(folder)
  await startConductorSession(
    {
      version: 1,
      job_id: 'q-off',
      attempt: 1,
      events_path: join(folder, 'events.jsonl'),
      agent: {
        system_prompt: AGENT_PROMPT,
        lessons: ['Lesson one.'],
        tools: ['Read', 'Bash'],
      },
      grant: null,
      sentinel: null,
    },
    'test',
  )
}

afterEach(() => {
  resetConductorSessionForTests()
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true })
})

describe('Conductor switch off', () => {
  test('system prompt and tool list are unchanged without a job', async () => {
    expect(process.env.CCZ_CONDUCTOR).toBeUndefined()
    const toolsBefore = toolNames()
    const promptBefore = await promptText()
    expect(promptBefore).not.toContain('Lessons from earlier jobs')
    expect(promptBefore).toContain('You are an interactive agent')

    await startJob()
    expect([...toolNames()].sort()).toEqual(['Bash', 'Read'])
    const promptWithJob = await promptText()
    expect(promptWithJob).toContain(AGENT_PROMPT)
    expect(promptWithJob).toContain(
      '# Lessons from earlier jobs\n- Lesson one.',
    )
    expect(promptWithJob).not.toContain('You are an interactive agent')

    resetConductorSessionForTests()
    expect(toolNames()).toEqual(toolsBefore)
    expect(await promptText()).toBe(promptBefore)
  }, 60_000)
})
