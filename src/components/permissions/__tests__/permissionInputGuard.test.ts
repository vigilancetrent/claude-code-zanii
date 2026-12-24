import { describe, expect, test } from 'bun:test'
import {
  createPermissionInputGuard,
  PERMISSION_INPUT_GUARD_MS,
} from '../permissionInputGuard'

describe('createPermissionInputGuard', () => {
  test('ignores answers that arrive right after the prompt appears', () => {
    const calls: string[] = []
    const guard = createPermissionInputGuard(1000, () => 1100)

    guard((value: string) => calls.push(value))('allow')

    expect(calls).toEqual([])
  })

  test('passes answers through once the guard window has passed', () => {
    const calls: string[] = []
    const guard = createPermissionInputGuard(
      1000,
      () => 1000 + PERMISSION_INPUT_GUARD_MS,
    )

    guard((value: string) => calls.push(value))('allow')

    expect(calls).toEqual(['allow'])
  })
})
