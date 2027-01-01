const DEFAULT_EXTRACTION_EVERY_TURNS = 1

function isPositiveWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export function resolveExtractionEveryTurns(
  settingValue: unknown,
  flagValue: unknown,
): number {
  if (isPositiveWholeNumber(settingValue)) return settingValue
  if (isPositiveWholeNumber(flagValue)) return flagValue
  return DEFAULT_EXTRACTION_EVERY_TURNS
}

export function isExtractionDue(
  turnsSinceLastExtraction: number,
  everyTurns: number,
): boolean {
  return turnsSinceLastExtraction >= everyTurns
}
