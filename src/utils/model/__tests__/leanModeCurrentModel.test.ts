import { afterEach, expect, test } from 'bun:test'
import { setMainLoopModelOverride } from '../../../bootstrap/state.js'
import { isLeanMode } from '../leanMode.js'

const savedEnv = { ...process.env }

afterEach(() => {
  process.env = { ...savedEnv }
  setMainLoopModelOverride(undefined)
})

test('lean mode follows the model picked with /model, not OPENAI_MODEL', () => {
  process.env.CLAUDE_CODE_USE_OPENAI = '1'
  delete process.env.OPENAI_AUTH_MODE
  delete process.env.CCZ_PROMPT
  process.env.OPENAI_BASE_URL = 'http://127.0.0.1:9/v1'
  process.env.OPENAI_MODEL = 'qwen4'
  expect(isLeanMode()).toBe(true)
  setMainLoopModelOverride('muse')
  expect(isLeanMode()).toBe(false)
  process.env.OPENAI_MODEL = 'muse'
  setMainLoopModelOverride('qwen4')
  expect(isLeanMode()).toBe(true)
})
