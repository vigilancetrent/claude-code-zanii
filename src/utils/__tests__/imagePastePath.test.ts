import { describe, expect, mock, test } from 'bun:test'
import { debugMock } from '../../../tests/mocks/debug'
import { logMock } from '../../../tests/mocks/log'

mock.module('src/utils/log.ts', logMock)
mock.module('src/utils/debug.ts', debugMock)

const { isImageFilePath } = await import('../imagePaste.js')

describe('isImageFilePath', () => {
  test('a web link ending in an image name is not a file path', () => {
    expect(isImageFilePath('https://example.com/cat.png')).toBe(false)
    expect(isImageFilePath('http://example.com/a/b.JPG')).toBe(false)
  })

  test('local image paths still match', () => {
    expect(isImageFilePath('/Users/me/cat.png')).toBe(true)
    expect(isImageFilePath('C:\\Users\\me\\cat.png')).toBe(true)
    expect(isImageFilePath("'/tmp/my\\ shot.jpeg'")).toBe(true)
  })
})
