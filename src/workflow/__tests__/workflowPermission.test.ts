import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  summarizeWorkflowCall,
  workflowClassifierInput,
  workflowSource,
} from '../workflowPermission.js'

const SOURCE_ROOT = join(import.meta.dir, '..', '..')

describe('workflowSource', () => {
  test('names where the script comes from', () => {
    expect(workflowSource({ name: 'review' })).toBe('saved workflow "review"')
    expect(workflowSource({ scriptPath: '/tmp/a.js' })).toBe(
      'script file /tmp/a.js',
    )
    expect(workflowSource({ script: 'return 1' })).toBe(
      'script written by the model',
    )
    expect(workflowSource({ resumeFromRunId: 'wf_abc123' })).toBe(
      'resume run wf_abc123',
    )
    expect(workflowSource({})).toBe('unknown source')
  })
})

describe('summarizeWorkflowCall', () => {
  test('shows the start of a long script and counts the rest', () => {
    const script = Array.from({ length: 20 }, (_, index) => `line ${index}`)
    const summary = summarizeWorkflowCall({ script: script.join('\n') })
    expect(summary.scriptPreview.split('\n')).toHaveLength(12)
    expect(summary.hiddenLineCount).toBe(8)
  })

  test('has no preview when the script is in a file', () => {
    const summary = summarizeWorkflowCall({ scriptPath: '/tmp/a.js' })
    expect(summary.scriptPreview).toBe('')
    expect(summary.hiddenLineCount).toBe(0)
  })
})

describe('workflowClassifierInput', () => {
  test('gives the classifier the whole inline script', () => {
    const script = 'const x = process.env\nreturn x'
    const text = workflowClassifierInput({ script })
    expect(text).toContain('run JavaScript inside the agent process')
    expect(text).toContain(script)
  })

  test('is never empty, so the classifier is not skipped', () => {
    expect(workflowClassifierInput({ name: 'review' })).not.toBe('')
    expect(workflowClassifierInput({})).not.toBe('')
  })
})

describe('Workflow tool permission wiring', () => {
  test('the tool asks for a decision and describes itself to the classifier', () => {
    const wiring = readFileSync(
      join(SOURCE_ROOT, 'workflow', 'wiring.ts'),
      'utf8',
    )
    expect(wiring).toContain("behavior: 'passthrough'")
    expect(wiring).toContain('toAutoClassifierInput')
  })

  test('the tool is not on the list that skips the auto mode classifier', () => {
    const safeList = readFileSync(
      join(SOURCE_ROOT, 'utils', 'permissions', 'classifierDecision.ts'),
      'utf8',
    )
    expect(safeList).not.toContain('WORKFLOW_TOOL_NAME')
    expect(safeList).not.toContain('workflow-engine')
  })
})
