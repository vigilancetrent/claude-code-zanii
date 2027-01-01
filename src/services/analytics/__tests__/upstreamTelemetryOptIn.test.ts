import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  is1PEventLoggingEnabled,
  UPSTREAM_TELEMETRY_OPT_IN_ENV,
} from '../firstPartyEventLogger.js'

const TOUCHED = [
  UPSTREAM_TELEMETRY_OPT_IN_ENV,
  'NODE_ENV',
  'DISABLE_TELEMETRY',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
]

describe('is1PEventLoggingEnabled', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const name of TOUCHED) {
      saved[name] = process.env[name]
      delete process.env[name]
    }
    process.env.NODE_ENV = 'production'
  })

  afterEach(() => {
    for (const name of TOUCHED) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  })

  test('is off when nothing is set', () => {
    expect(is1PEventLoggingEnabled()).toBe(false)
  })

  test('is on only with the opt-in variable', () => {
    process.env[UPSTREAM_TELEMETRY_OPT_IN_ENV] = '1'
    expect(is1PEventLoggingEnabled()).toBe(true)
  })

  test('DISABLE_TELEMETRY still wins over the opt-in', () => {
    process.env[UPSTREAM_TELEMETRY_OPT_IN_ENV] = '1'
    process.env.DISABLE_TELEMETRY = '1'
    expect(is1PEventLoggingEnabled()).toBe(false)
  })
})
