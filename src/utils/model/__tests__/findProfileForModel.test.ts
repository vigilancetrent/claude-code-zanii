import { describe, expect, test } from 'bun:test'
import { findProfileForModel } from '../serverProfile.js'

const profiles = {
  qwen: { baseUrl: 'http://host:8135/v1', model: 'qwen' },
  muse: { baseUrl: 'http://host:8136/v1', model: 'muse' },
}

describe('findProfileForModel', () => {
  test('routes a model owned by another saved server to that server', () => {
    expect(
      findProfileForModel(profiles, 'qwen', 'http://host:8136/v1')?.baseUrl,
    ).toBe('http://host:8135/v1')
  })

  test('keeps the active server when it owns the model', () => {
    expect(
      findProfileForModel(profiles, 'muse', 'http://host:8136/v1'),
    ).toBeUndefined()
  })

  test('keeps the active server for a model no profile owns', () => {
    expect(
      findProfileForModel(profiles, 'other', 'http://host:8136/v1'),
    ).toBeUndefined()
  })
})
