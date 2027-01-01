import { describe, expect, test } from 'bun:test'
import { DEFAULT_WORKFLOW_TOKEN_BUDGET } from '../constants.js'
import {
  Budget,
  BudgetExhaustedError,
  resolveWorkflowBudgetTotal,
} from '../engine/budget.js'

test('total=null means unlimited', () => {
  const b = new Budget(null)
  expect(b.total).toBeNull()
  expect(b.remaining()).toBe(Infinity)
  b.addOutputTokens(999999)
  expect(b.spent()).toBe(999999)
  expect(() => b.assertCanSpend()).not.toThrow()
})

test('accumulates and throws when cap exceeded', () => {
  const b = new Budget(100)
  expect(b.remaining()).toBe(100)
  b.addOutputTokens(40)
  expect(b.spent()).toBe(40)
  expect(b.remaining()).toBe(60)
  expect(() => b.assertCanSpend()).not.toThrow()
  b.addOutputTokens(60)
  expect(b.spent()).toBe(100)
  expect(() => b.assertCanSpend()).toThrow(BudgetExhaustedError)
})

test('addOutputTokens ignores negative values', () => {
  const b = new Budget(100)
  b.addOutputTokens(-50)
  expect(b.spent()).toBe(0)
})

describe('resolveWorkflowBudgetTotal', () => {
  test('uses the default ceiling when the caller passes none', () => {
    expect(resolveWorkflowBudgetTotal(null)).toBe(DEFAULT_WORKFLOW_TOKEN_BUDGET)
    expect(resolveWorkflowBudgetTotal(undefined)).toBe(5_000_000)
  })

  test('the caller wins over the setting, the setting over the default', () => {
    expect(resolveWorkflowBudgetTotal(1000, 20_000_000)).toBe(1000)
    expect(resolveWorkflowBudgetTotal(null, 20_000_000)).toBe(20_000_000)
  })

  test('ignores values that are not positive numbers', () => {
    expect(resolveWorkflowBudgetTotal(0, -5)).toBe(
      DEFAULT_WORKFLOW_TOKEN_BUDGET,
    )
    expect(resolveWorkflowBudgetTotal(Number.NaN)).toBe(
      DEFAULT_WORKFLOW_TOKEN_BUDGET,
    )
  })

  test('a run with the default budget stops once it is spent', () => {
    const budget = new Budget(resolveWorkflowBudgetTotal(null))
    budget.addOutputTokens(DEFAULT_WORKFLOW_TOKEN_BUDGET)
    expect(() => budget.assertCanSpend()).toThrow(BudgetExhaustedError)
  })
})
