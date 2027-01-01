export const MAX_PRICE_PER_MILLION_USD = 10_000

export const MODEL_PRICE_USAGE =
  'Usage: /model-price <input per million> <output per million>\nExample: /model-price 0.5 1.5\nPrices are US dollars per million tokens. Use 0 0 for a model that costs nothing.'

export type ModelPrice = { input: number; output: number }

const PLAIN_DECIMAL = /^\d+(\.\d+)?$/

function parsePrice(word: string): number | null {
  if (!PLAIN_DECIMAL.test(word)) return null
  const price = Number(word)
  if (!Number.isFinite(price) || price > MAX_PRICE_PER_MILLION_USD) return null
  return price
}

export function parseModelPriceArgs(
  args: string,
): ModelPrice | { error: string } {
  const words = args.trim().split(/\s+/).filter(Boolean)
  if (words.length !== 2) return { error: MODEL_PRICE_USAGE }
  const input = parsePrice(words[0]!)
  const output = parsePrice(words[1]!)
  if (input === null || output === null) {
    return {
      error: `Each price must be a plain number from 0 to ${MAX_PRICE_PER_MILLION_USD}.\n\n${MODEL_PRICE_USAGE}`,
    }
  }
  return { input, output }
}
