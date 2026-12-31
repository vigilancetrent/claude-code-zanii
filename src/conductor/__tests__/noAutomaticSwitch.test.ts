import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { isConductorRun, setConductorRun } from '../runState.js'
import { getRuntimeMainLoopModel } from '../../utils/model/model.js'

const SOURCE_FOLDER = resolve(import.meta.dir, '..', '..')

function readSource(name: string): string {
  return readFileSync(resolve(SOURCE_FOLDER, name), 'utf8')
}

afterEach(() => setConductorRun(false))

describe('no automatic model or provider switch', () => {
  test('plan mode keeps the model of the job', () => {
    const previous = process.env.ANTHROPIC_MODEL
    process.env.ANTHROPIC_MODEL = 'haiku'
    const ask = () =>
      getRuntimeMainLoopModel({ permissionMode: 'plan', mainLoopModel: 'm' })
    expect(isConductorRun()).toBe(false)
    const normal = ask()
    setConductorRun(true)
    expect(ask()).toBe('m')
    setConductorRun(false)
    expect(ask()).toBe(normal)
    if (previous === undefined) delete process.env.ANTHROPIC_MODEL
    else process.env.ANTHROPIC_MODEL = previous
  })

  test.each([
    ['query.ts', 'isConductorRun() ? undefined : params.fallbackModel'],
    ['utils/model/connections.ts', 'isConductorRun() || !getFallbackOrder()'],
    ['services/api/claude.ts', '!isConductorRun() &&'],
  ])('%s asks whether this is a Conductor run', (file, guard) => {
    expect(readSource(file)).toContain(guard)
  })
})
