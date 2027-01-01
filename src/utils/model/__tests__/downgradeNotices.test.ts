import { beforeEach, describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../../tests/mocks/debug'

mock.module('src/utils/debug.ts', debugMock)

const {
  _resetDowngradesForTests,
  downgradeNoticed,
  downgradeNoticeText,
  getRecordedDowngrades,
  noticeDowngrade,
  recordDowngrade,
} = await import('../downgradeNotices.js')

const cut = (model: string) => ({
  kind: 'thinking_cut' as const,
  model,
  lowered: 'thinking was cut off',
  reason: 'it passed 32000 characters',
})

describe('downgrade notices', () => {
  beforeEach(() => {
    _resetDowngradesForTests()
    downgradeNoticed.clear()
  })

  test('the first of a kind for a model is new, a repeat is not', () => {
    expect(recordDowngrade(cut('qwen4'))).toBe(true)
    expect(recordDowngrade(cut('qwen4'))).toBe(false)
    expect(getRecordedDowngrades()).toHaveLength(2)
  })

  test('another model or another kind gets its own notice', () => {
    recordDowngrade(cut('qwen4'))
    expect(recordDowngrade(cut('glm-5'))).toBe(true)
    expect(recordDowngrade({ ...cut('qwen4'), kind: 'images_dropped' })).toBe(
      true,
    )
  })

  test('an interactive session gets one line per kind and model', () => {
    const shown: string[] = []
    downgradeNoticed.subscribe(text => shown.push(text))
    noticeDowngrade(cut('qwen4'), false)
    noticeDowngrade(cut('qwen4'), false)
    expect(shown).toEqual([downgradeNoticeText(cut('qwen4'))])
    expect(shown[0]).toContain('qwen4')
    expect(shown[0]).toContain('32000')
  })

  test('print mode writes the line to standard error once', () => {
    const written: string[] = []
    const realWrite = process.stderr.write
    process.stderr.write = ((chunk: string) => {
      written.push(chunk)
      return true
    }) as typeof process.stderr.write
    const shown: string[] = []
    downgradeNoticed.subscribe(text => shown.push(text))
    try {
      noticeDowngrade(cut('qwen4'), true)
      noticeDowngrade(cut('qwen4'), true)
    } finally {
      process.stderr.write = realWrite
    }
    expect(written).toEqual([`${downgradeNoticeText(cut('qwen4'))}\n`])
    expect(shown).toEqual([])
  })
})
