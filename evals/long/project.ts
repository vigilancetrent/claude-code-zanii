const LCG_MULTIPLIER = 1_103_515_245
const LCG_INCREMENT = 12_345
const LCG_MODULUS = 2 ** 31

export function seededNumbers(seed: number): (below: number) => number {
  let state = seed
  return below => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS
    return Math.floor((state / LCG_MODULUS) * below)
  }
}

export function roundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator))
}
