import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInstinct } from '../instinctParser.js'
import {
  loadInstincts,
  outcomeConfidenceDelta,
  upsertInstinct,
} from '../instinctStore.js'
import {
  approvePendingArtifact,
  formatPendingArtifacts,
  listPendingArtifacts,
  queuePendingArtifact,
  rejectPendingArtifact,
} from '../pendingArtifacts.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-learning-pending-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10 })
})

function skillInput(name: string) {
  return {
    kind: 'skill' as const,
    name,
    description: `Learned ${name}`,
    content: `---\nname: ${name}\n---\n\n# ${name}\n\nUse the project test runner.\n`,
    targetFile: join(root, 'config', 'skills', name, 'SKILL.md'),
  }
}

describe('pending learned artifacts', () => {
  test('a queued item is listed and is not written to its target', async () => {
    const input = skillInput('run-tests')
    await queuePendingArtifact(input, root)

    const pending = await listPendingArtifacts(root)
    expect(pending.map(item => item.id)).toEqual(['skill-run-tests'])
    expect(existsSync(input.targetFile)).toBe(false)
    expect(formatPendingArtifacts(pending)).toContain(
      'Use the project test runner.',
    )
  })

  test('approval writes the file and removes the item from the queue', async () => {
    const input = skillInput('run-tests')
    await queuePendingArtifact(input, root)

    const result = await approvePendingArtifact('skill-run-tests', root)

    expect(result).toEqual({ ok: true, activePath: input.targetFile })
    expect(readFileSync(input.targetFile, 'utf8')).toBe(input.content)
    expect(await listPendingArtifacts(root)).toEqual([])
  })

  test('a rejected item is never written and is not queued again', async () => {
    const input = skillInput('run-tests')
    await queuePendingArtifact(input, root)

    expect(await rejectPendingArtifact('skill-run-tests', root)).toBe(true)
    expect(await queuePendingArtifact(input, root)).toBeNull()
    expect(await listPendingArtifacts(root)).toEqual([])
    expect(await approvePendingArtifact('skill-run-tests', root)).toEqual({
      ok: false,
      error: 'No pending item named skill-run-tests.',
    })
    expect(existsSync(input.targetFile)).toBe(false)
  })

  test('approval refuses a target outside skills, commands and agents', async () => {
    const outside = join(root, 'settings.json')
    await queuePendingArtifact(
      { ...skillInput('escape'), targetFile: outside },
      root,
    )

    const result = await approvePendingArtifact('skill-escape', root)

    expect(result.ok).toBe(false)
    expect(existsSync(outside)).toBe(false)
  })

  test('an unknown id is reported and a path-like id matches nothing', async () => {
    expect((await approvePendingArtifact('../x', root)).ok).toBe(false)
    expect(await rejectPendingArtifact('missing', root)).toBe(false)
  })
})

describe('instinct confidence rule', () => {
  test('only a confirmed success raises confidence', () => {
    expect(outcomeConfidenceDelta('success')).toBeGreaterThan(0)
    expect(outcomeConfidenceDelta('failure')).toBeLessThan(0)
    expect(outcomeConfidenceDelta('unknown')).toBe(0)
    expect(outcomeConfidenceDelta(undefined)).toBe(0)
  })

  test('repeating an instinct with an unknown outcome leaves confidence unchanged', async () => {
    const options = { rootDir: root }
    const candidate = {
      trigger: 'When running tests',
      action: 'Use bun test',
      confidence: 0.5,
      domain: 'testing' as const,
      source: 'session-observation' as const,
      scope: 'global' as const,
      evidence: ['seen once'],
    }
    const first = await upsertInstinct(createInstinct(candidate), options)
    await upsertInstinct(
      createInstinct({ ...candidate, evidenceOutcome: 'unknown' }),
      options,
    )
    await upsertInstinct(createInstinct(candidate), options)

    const stored = (await loadInstincts(options)).find(i => i.id === first.id)
    expect(stored?.confidence).toBe(first.confidence)

    await upsertInstinct(
      createInstinct({ ...candidate, evidenceOutcome: 'success' }),
      options,
    )
    const raised = (await loadInstincts(options)).find(i => i.id === first.id)
    expect(raised?.confidence).toBeGreaterThan(first.confidence)
  })
})
