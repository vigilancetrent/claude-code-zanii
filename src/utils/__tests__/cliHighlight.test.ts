import { describe, expect, test } from 'bun:test'
import {
  MAX_HIGHLIGHT_LINE_LENGTH,
  MAX_HIGHLIGHT_TOTAL_LENGTH,
  getCliHighlightPromise,
  isTooLongToHighlight,
} from '../cliHighlight'

describe('isTooLongToHighlight', () => {
  test('allows normal code', () => {
    expect(isTooLongToHighlight('const a = 1\n\nconst b = 2')).toBe(false)
  })

  test('rejects a single very long line', () => {
    const code = `short\n${'x'.repeat(MAX_HIGHLIGHT_LINE_LENGTH + 1)}\nshort`
    expect(isTooLongToHighlight(code)).toBe(true)
  })

  test('rejects very large input', () => {
    const code = 'ab\n'.repeat(MAX_HIGHLIGHT_TOTAL_LENGTH / 3 + 1)
    expect(isTooLongToHighlight(code)).toBe(true)
  })

  test('highlight returns a long line unchanged', async () => {
    const hl = await getCliHighlightPromise()
    const code = `const a = "${'x'.repeat(MAX_HIGHLIGHT_LINE_LENGTH)}"`
    expect(hl?.highlight(code, { language: 'js' })).toBe(code)
  })
})
