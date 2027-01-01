import { DEFAULT_WORKFLOW_TOKEN_BUDGET } from '../constants.js'

export class BudgetExhaustedError extends Error {
  constructor() {
    super('workflow token budget exhausted (budget.total reached the cap)')
    this.name = 'BudgetExhaustedError'
  }
}

/**
 * Token budget accumulator. The script reads via `budget.total / budget.spent() / budget.remaining()`;
 * assertCanSpend() enforces a hard cap before each agent() call.
 */
export class Budget {
  private spentTokens = 0

  constructor(readonly total: number | null) {}

  spent(): number {
    return this.spentTokens
  }

  remaining(): number {
    return this.total == null
      ? Infinity
      : Math.max(0, this.total - this.spentTokens)
  }

  addOutputTokens(n: number): void {
    if (n > 0) this.spentTokens += n
  }

  assertCanSpend(): void {
    if (this.total != null && this.spentTokens >= this.total) {
      throw new BudgetExhaustedError()
    }
  }
}

function isPositiveNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function resolveWorkflowBudgetTotal(
  callerBudget: number | null | undefined,
  configuredBudget?: number,
): number {
  if (isPositiveNumber(callerBudget)) return callerBudget
  if (isPositiveNumber(configuredBudget)) return configuredBudget
  return DEFAULT_WORKFLOW_TOKEN_BUDGET
}
