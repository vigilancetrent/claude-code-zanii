import { describe, expect, test } from 'bun:test'
import { buildLargeToolResultMessage } from '../toolResultStorage.js'

const saved = {
  filepath: '/tmp/tool-results/abc.txt',
  originalSize: 90_000,
  isJson: false,
  preview: 'first lines',
  hasMore: true,
}

describe('buildLargeToolResultMessage', () => {
  test('names the saved file and adds no limit line by default', () => {
    const message = buildLargeToolResultMessage(saved)
    expect(message).toContain(saved.filepath)
    expect(message).not.toContain('context window')
  })

  test('states the limit and how to read the rest when the window set it', () => {
    const message = buildLargeToolResultMessage(saved, 16_000)
    expect(message).toContain('16000 characters')
    expect(message).toContain(saved.filepath)
    expect(message).toContain('offset and limit')
  })
})
