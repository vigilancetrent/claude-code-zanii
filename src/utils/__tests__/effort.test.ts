import { describe, expect, test, beforeEach, afterEach, mock } from 'bun:test'

// Mock heavy dependencies to avoid import chain issues
mock.module('src/utils/thinking.js', () => ({
  isUltrathinkEnabled: () => false,
}))
const settingsWrites: unknown[] = []
mock.module('src/utils/settings/settings.js', () => ({
  getInitialSettings: () => ({}),
  getSettingsForSource: () => ({}),
  updateSettingsForSource: (_source: string, settings: unknown) => {
    settingsWrites.push(settings)
    return { error: null }
  },
}))
mock.module('src/utils/auth.js', () => ({
  isProSubscriber: () => false,
  isMaxSubscriber: () => false,
  isTeamSubscriber: () => false,
}))
mock.module('src/services/analytics/growthbook.js', () => ({
  getFeatureValue_CACHED_MAY_BE_STALE: (_key: string, defaultValue: unknown) =>
    defaultValue ?? {},
}))
mock.module('src/utils/model/modelSupportOverrides.js', () => ({
  get3PModelCapabilityOverride: () => undefined,
}))

const {
  isEffortLevel,
  parseEffortValue,
  isValidNumericEffort,
  convertEffortValueToLevel,
  getEffortLevelDescription,
  resolvePickerEffortPersistence,
  clampEffortToMax,
  EFFORT_LEVELS,
  resolveTaskEffort,
  getEffortTaskClass,
  persistEffortLevel,
} = await import('src/utils/effort.js')

describe('clampEffortToMax', () => {
  test('clamps levels above the cap', () => {
    expect(clampEffortToMax('max', 'high')).toBe('high')
    expect(clampEffortToMax('xhigh', 'medium')).toBe('medium')
  })

  test('leaves levels at or below the cap', () => {
    expect(clampEffortToMax('low', 'high')).toBe('low')
    expect(clampEffortToMax('high', 'high')).toBe('high')
  })

  test('passes through undefined value, undefined cap, and numeric effort', () => {
    expect(clampEffortToMax(undefined, 'low')).toBeUndefined()
    expect(clampEffortToMax('max', undefined)).toBe('max')
    expect(clampEffortToMax(90, 'low')).toBe(90)
  })
})

// ─── EFFORT_LEVELS constant ────────────────────────────────────────────

describe('EFFORT_LEVELS', () => {
  test('contains the five canonical levels', () => {
    expect(EFFORT_LEVELS).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })
})

// ─── isEffortLevel ─────────────────────────────────────────────────────

describe('isEffortLevel', () => {
  test("returns true for 'low'", () => {
    expect(isEffortLevel('low')).toBe(true)
  })

  test("returns true for 'medium'", () => {
    expect(isEffortLevel('medium')).toBe(true)
  })

  test("returns true for 'high'", () => {
    expect(isEffortLevel('high')).toBe(true)
  })

  test("returns true for 'max'", () => {
    expect(isEffortLevel('max')).toBe(true)
  })

  test("returns false for 'invalid'", () => {
    expect(isEffortLevel('invalid')).toBe(false)
  })

  test('returns false for empty string', () => {
    expect(isEffortLevel('')).toBe(false)
  })
})

// ─── parseEffortValue ──────────────────────────────────────────────────

describe('parseEffortValue', () => {
  test('returns undefined for undefined', () => {
    expect(parseEffortValue(undefined)).toBeUndefined()
  })

  test('returns undefined for null', () => {
    expect(parseEffortValue(null)).toBeUndefined()
  })

  test('returns undefined for empty string', () => {
    expect(parseEffortValue('')).toBeUndefined()
  })

  test('returns number for integer input', () => {
    expect(parseEffortValue(42)).toBe(42)
  })

  test('returns string for valid effort level string', () => {
    expect(parseEffortValue('low')).toBe('low')
    expect(parseEffortValue('medium')).toBe('medium')
    expect(parseEffortValue('high')).toBe('high')
    expect(parseEffortValue('max')).toBe('max')
  })

  test('parses numeric string to number', () => {
    expect(parseEffortValue('42')).toBe(42)
  })

  test('returns undefined for invalid string', () => {
    expect(parseEffortValue('invalid')).toBeUndefined()
  })

  test('non-integer number falls through to string parsing (parseInt truncates)', () => {
    // 3.14 fails isValidNumericEffort, then String(3.14) -> "3.14" -> parseInt = 3
    expect(parseEffortValue(3.14)).toBe(3)
  })

  test('handles case-insensitive effort level strings', () => {
    expect(parseEffortValue('LOW')).toBe('low')
    expect(parseEffortValue('HIGH')).toBe('high')
  })
})

// ─── isValidNumericEffort ──────────────────────────────────────────────

describe('isValidNumericEffort', () => {
  test('returns true for integer', () => {
    expect(isValidNumericEffort(50)).toBe(true)
  })

  test('returns true for zero', () => {
    expect(isValidNumericEffort(0)).toBe(true)
  })

  test('returns true for negative integer', () => {
    expect(isValidNumericEffort(-1)).toBe(true)
  })

  test('returns false for float', () => {
    expect(isValidNumericEffort(3.14)).toBe(false)
  })

  test('returns false for NaN', () => {
    expect(isValidNumericEffort(NaN)).toBe(false)
  })

  test('returns false for Infinity', () => {
    expect(isValidNumericEffort(Infinity)).toBe(false)
  })
})

// ─── convertEffortValueToLevel ─────────────────────────────────────────

describe('convertEffortValueToLevel', () => {
  test('returns valid effort level string as-is', () => {
    expect(convertEffortValueToLevel('low')).toBe('low')
    expect(convertEffortValueToLevel('medium')).toBe('medium')
    expect(convertEffortValueToLevel('high')).toBe('high')
    expect(convertEffortValueToLevel('max')).toBe('max')
  })

  test("returns 'high' for unknown string", () => {
    expect(convertEffortValueToLevel('unknown' as any)).toBe('high')
  })

  test("non-ant numeric value returns 'high'", () => {
    const saved = process.env.USER_TYPE
    delete process.env.USER_TYPE

    expect(convertEffortValueToLevel(50)).toBe('high')
    expect(convertEffortValueToLevel(100)).toBe('high')

    process.env.USER_TYPE = saved
  })

  describe('ant numeric mapping', () => {
    let savedUserType: string | undefined

    beforeEach(() => {
      savedUserType = process.env.USER_TYPE
      process.env.USER_TYPE = 'ant'
    })

    afterEach(() => {
      if (savedUserType === undefined) {
        delete process.env.USER_TYPE
      } else {
        process.env.USER_TYPE = savedUserType
      }
    })

    test("value <= 50 maps to 'low'", () => {
      expect(convertEffortValueToLevel(50)).toBe('low')
      expect(convertEffortValueToLevel(0)).toBe('low')
      expect(convertEffortValueToLevel(-10)).toBe('low')
    })

    test("value 51-85 maps to 'medium'", () => {
      expect(convertEffortValueToLevel(51)).toBe('medium')
      expect(convertEffortValueToLevel(85)).toBe('medium')
    })

    test("value 86-100 maps to 'high'", () => {
      expect(convertEffortValueToLevel(86)).toBe('high')
      expect(convertEffortValueToLevel(100)).toBe('high')
    })

    test("value > 100 maps to 'max'", () => {
      expect(convertEffortValueToLevel(101)).toBe('max')
      expect(convertEffortValueToLevel(200)).toBe('max')
    })
  })
})

// ─── getEffortLevelDescription ─────────────────────────────────────────

describe('getEffortLevelDescription', () => {
  test("returns description for 'low'", () => {
    const desc = getEffortLevelDescription('low')
    expect(desc).toContain('Quick')
  })

  test("returns description for 'medium'", () => {
    const desc = getEffortLevelDescription('medium')
    expect(desc).toContain('Balanced')
  })

  test("returns description for 'high'", () => {
    const desc = getEffortLevelDescription('high')
    expect(desc).toContain('Comprehensive')
  })

  test("returns description for 'max'", () => {
    const desc = getEffortLevelDescription('max')
    expect(desc).toContain('Maximum')
  })

  test('max description does not contain model names', () => {
    const desc = getEffortLevelDescription('max')
    expect(desc).not.toContain('Opus')
    expect(desc).not.toContain('DeepSeek')
  })

  test("returns description for 'xhigh'", () => {
    const desc = getEffortLevelDescription('xhigh')
    expect(desc).toContain('Extended reasoning')
  })

  test('xhigh description does not contain model names', () => {
    const desc = getEffortLevelDescription('xhigh')
    expect(desc).not.toContain('Opus')
  })
})

// ─── resolvePickerEffortPersistence ────────────────────────────────────

describe('resolvePickerEffortPersistence', () => {
  test('returns undefined when picked matches model default and no prior persistence', () => {
    const result = resolvePickerEffortPersistence(
      'high',
      'high',
      undefined,
      false,
    )
    expect(result).toBeUndefined()
  })

  test('returns picked when it differs from model default', () => {
    const result = resolvePickerEffortPersistence(
      'low',
      'high',
      undefined,
      false,
    )
    expect(result).toBe('low')
  })

  test('returns picked when priorPersisted is set (even if same as default)', () => {
    const result = resolvePickerEffortPersistence('high', 'high', 'high', false)
    expect(result).toBe('high')
  })

  test('returns picked when toggledInPicker is true (even if same as default)', () => {
    const result = resolvePickerEffortPersistence(
      'high',
      'high',
      undefined,
      true,
    )
    expect(result).toBe('high')
  })

  test('returns undefined picked value when no explicit and matches default', () => {
    const result = resolvePickerEffortPersistence(
      undefined,
      'high' as any,
      undefined,
      false,
    )
    expect(result).toBeUndefined()
  })
})

// ─── modelSupportsMaxEffort ────────────────────────────────────────────

describe('modelSupportsMaxEffort', () => {
  test('returns true for opus-4-7', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('claude-opus-4-7-20250918')).toBe(true)
  })

  test('returns true for opus-4-6', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('claude-opus-4-6-20250514')).toBe(true)
  })

  test('returns true for sonnet models', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('claude-sonnet-4-6-20250514')).toBe(true)
  })

  test('returns true for haiku models', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('claude-haiku-4-5-20251001')).toBe(true)
  })

  test('returns true for deepseek models', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('deepseek-v4-pro')).toBe(true)
  })

  test('returns true for unknown models', async () => {
    const { modelSupportsMaxEffort } = await import('src/utils/effort.js')
    expect(modelSupportsMaxEffort('some-random-model')).toBe(true)
  })
})

// ─── modelSupportsXhighEffort ──────────────────────────────────────────

describe('modelSupportsXhighEffort', () => {
  test('returns true for opus-4-7', async () => {
    const { modelSupportsXhighEffort } = await import('src/utils/effort.js')
    expect(modelSupportsXhighEffort('claude-opus-4-7-20250918')).toBe(true)
  })

  test('returns true for sonnet models', async () => {
    const { modelSupportsXhighEffort } = await import('src/utils/effort.js')
    expect(modelSupportsXhighEffort('claude-sonnet-4-6-20250514')).toBe(true)
  })

  test('returns true for haiku models', async () => {
    const { modelSupportsXhighEffort } = await import('src/utils/effort.js')
    expect(modelSupportsXhighEffort('claude-haiku-4-5-20251001')).toBe(true)
  })

  test('returns true for unknown models', async () => {
    const { modelSupportsXhighEffort } = await import('src/utils/effort.js')
    expect(modelSupportsXhighEffort('some-random-model')).toBe(true)
  })
})

describe('stepEffortLevel', () => {
  const { stepEffortLevel } = require('../effort') as typeof import('../effort')
  const all = ['low', 'medium', 'high', 'xhigh', 'max'] as const
  test('steps up and down through allowed levels', () => {
    expect(stepEffortLevel('high', 1, all)).toBe('xhigh')
    expect(stepEffortLevel('high', -1, all)).toBe('medium')
  })
  test('stops at the ends', () => {
    expect(stepEffortLevel('max', 1, all)).toBeUndefined()
    expect(stepEffortLevel('low', -1, all)).toBeUndefined()
  })
  test('skips levels the model does not allow and respects the cap', () => {
    expect(stepEffortLevel('high', 1, ['low', 'medium', 'high', 'max'])).toBe(
      'max',
    )
    expect(stepEffortLevel('max', -1, ['low', 'medium', 'high'])).toBe('high')
    expect(
      stepEffortLevel('high', 1, ['low', 'medium', 'high']),
    ).toBeUndefined()
  })
})

describe('getEffortTaskClass', () => {
  test('classifies query sources', () => {
    expect(getEffortTaskClass(undefined)).toBe('main')
    expect(getEffortTaskClass('repl_main_thread:outputStyle:x')).toBe('main')
    expect(getEffortTaskClass('sdk')).toBe('main')
    expect(getEffortTaskClass('agent:custom')).toBe('subagent')
    expect(getEffortTaskClass('compact')).toBe('compact')
    expect(getEffortTaskClass('generate_session_title')).toBe('side')
    expect(getEffortTaskClass('auto_mode')).toBe('side')
  })
})

describe('resolveTaskEffort', () => {
  const supported = { modelSupportsEffort: true }

  test('main keeps the user effort', () => {
    expect(
      resolveTaskEffort({ ...supported, taskClass: 'main', baseEffort: 'max' }),
    ).toBe('max')
  })

  test('side defaults to low', () => {
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'side',
        baseEffort: 'high',
      }),
    ).toBe('low')
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'side',
        baseEffort: undefined,
      }),
    ).toBe('low')
  })

  test('compact defaults to medium but never above the user effort', () => {
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'compact',
        baseEffort: 'high',
      }),
    ).toBe('medium')
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'compact',
        baseEffort: 'low',
      }),
    ).toBe('low')
  })

  test('user override per class wins', () => {
    const taskOverrides = {
      side: 'high',
      compact: 'xhigh',
      subagent: 'low',
    } as const
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'side',
        baseEffort: 'low',
        taskOverrides,
      }),
    ).toBe('high')
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'compact',
        baseEffort: 'low',
        taskOverrides,
      }),
    ).toBe('xhigh')
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'subagent',
        baseEffort: 'high',
        taskOverrides,
      }),
    ).toBe('low')
  })

  test('subagent uses the user effort when nothing is set', () => {
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'subagent',
        baseEffort: 'high',
      }),
    ).toBe('high')
  })

  test('agent frontmatter effort wins over the subagent override', () => {
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'subagent',
        baseEffort: 'high',
        agentEffort: 'max',
        taskOverrides: { subagent: 'low' },
      }),
    ).toBe('max')
  })

  test('maxEffortLevel clamps the result', () => {
    expect(
      resolveTaskEffort({
        ...supported,
        taskClass: 'side',
        baseEffort: 'high',
        taskOverrides: { side: 'max' },
        maxEffortLevel: 'medium',
      }),
    ).toBe('medium')
  })

  test('unsupported model gets no task adjustment', () => {
    expect(
      resolveTaskEffort({
        modelSupportsEffort: false,
        taskClass: 'side',
        baseEffort: undefined,
      }),
    ).toBeUndefined()
  })
})

describe('persistEffortLevel', () => {
  test('saves persistable levels to user settings', () => {
    settingsWrites.length = 0
    expect(persistEffortLevel('xhigh').error).toBeNull()
    expect(settingsWrites).toEqual([{ effortLevel: 'xhigh' }])
  })

  test('skips session-only values', () => {
    settingsWrites.length = 0
    persistEffortLevel(42)
    expect(settingsWrites).toEqual([])
  })
})

describe('EFFORT_LEVELS for --effort', () => {
  test('includes xhigh', () => {
    expect(isEffortLevel('xhigh')).toBe(true)
    expect(EFFORT_LEVELS).toContain('xhigh')
  })
})
