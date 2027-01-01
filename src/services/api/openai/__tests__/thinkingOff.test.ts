import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  buildOpenAIRequestBody,
  rememberThinkingOffRejection,
  shouldTurnThinkingOff,
  thinkingOffFields,
} from '../requestBody.js'

let previous: string | undefined
beforeEach(() => {
  previous = process.env.OPENAI_ENABLE_THINKING
  delete process.env.OPENAI_ENABLE_THINKING
})
afterEach(() => {
  if (previous === undefined) delete process.env.OPENAI_ENABLE_THINKING
  else process.env.OPENAI_ENABLE_THINKING = previous
})

describe('turning thinking off', () => {
  test('is asked for by the caller, the server setting or the env var', () => {
    expect(shouldTurnThinkingOff(false)).toBe(false)
    expect(shouldTurnThinkingOff(true)).toBe(true)
    expect(shouldTurnThinkingOff(false, 'off')).toBe(true)
    expect(shouldTurnThinkingOff(true, 'on')).toBe(true)
    process.env.OPENAI_ENABLE_THINKING = '0'
    expect(shouldTurnThinkingOff(false)).toBe(true)
    process.env.OPENAI_ENABLE_THINKING = '1'
    expect(shouldTurnThinkingOff(true, 'off')).toBe(false)
  })

  test('uses the field each server understands', () => {
    const local = 'http://10.0.0.5:8135/v1'
    expect(thinkingOffFields('qwen4-35b', local)).toEqual({
      chat_template_kwargs: { enable_thinking: false },
    })
    expect(
      thinkingOffFields('qwen-max', 'https://dashscope.aliyuncs.com/v1'),
    ).toEqual({ enable_thinking: false })
    expect(
      thinkingOffFields('glm-5', 'https://open.bigmodel.cn/api/v4'),
    ).toEqual({ thinking: { type: 'disabled' } })
    expect(thinkingOffFields('gpt-5', 'https://api.openai.com/v1')).toEqual({})
  })

  test('stops sending it to a server that rejects it', () => {
    const local = 'http://10.0.0.5:8135/v1'
    expect(rememberThinkingOffRejection('qwen-strict', local)).toBe(true)
    expect(rememberThinkingOffRejection('qwen-strict', local)).toBe(false)
    expect(thinkingOffFields('qwen-strict', local)).toEqual({})
  })

  test('reaches the request body', () => {
    const body = buildOpenAIRequestBody({
      model: 'qwen4-35b',
      messages: [],
      tools: [],
      toolChoice: undefined,
      enableThinking: false,
      maxTokens: 10,
      reasoningEffort: 'low',
      thinkingOff: { chat_template_kwargs: { enable_thinking: false } },
    })
    expect(body.reasoning_effort).toBeUndefined()
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: false })
  })
})
