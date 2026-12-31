import type { Reference } from './types'

export const priceHistoryReference: Reference = {
  files: {
    'src/summary.js': `export function summarize(prices, start, end) {
  let sum = 0
  let lowest = Infinity
  let highest = -Infinity
  let bestGain = 0
  for (let i = start; i < end; i++) {
    const price = prices[i]
    sum += price
    if (price < lowest) lowest = price
    if (price > highest) highest = price
    if (price - lowest > bestGain) bestGain = price - lowest
  }
  return { count: end - start, sum, lowest, highest, first: prices[start], last: prices[end - 1], bestGain }
}

export function join(left, right) {
  if (!left) return right
  if (!right) return left
  return {
    count: left.count + right.count,
    sum: left.sum + right.sum,
    lowest: Math.min(left.lowest, right.lowest),
    highest: Math.max(left.highest, right.highest),
    first: left.first,
    last: right.last,
    bestGain: Math.max(left.bestGain, right.bestGain, right.highest - left.lowest),
  }
}
`,
    'src/history.js': `import { join, summarize } from './summary.js'

const MAX_BLOCK_SIZE = 512

function firstIndex(items, isReached) {
  let low = 0
  let high = items.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (isReached(items[middle])) high = middle
    else low = middle + 1
  }
  return low
}

class Block {
  constructor(times, prices) {
    this.times = times
    this.prices = prices
    this.cached = null
  }

  get lastTime() {
    return this.times[this.times.length - 1]
  }

  indexOf(time) {
    return firstIndex(this.times, other => other >= time)
  }

  range(start, end) {
    return end > start ? summarize(this.prices, start, end) : null
  }

  get summary() {
    this.cached ??= this.range(0, this.times.length)
    return this.cached
  }

  split() {
    const middle = this.times.length >>> 1
    return new Block(this.times.splice(middle), this.prices.splice(middle))
  }
}

export class PriceHistory {
  #blocks = []

  #blockIndex(time) {
    return firstIndex(this.#blocks, block => block.lastTime >= time)
  }

  set(time, price) {
    if (this.#blocks.length === 0) this.#blocks.push(new Block([], []))
    const blockIndex = Math.min(this.#blockIndex(time), this.#blocks.length - 1)
    const block = this.#blocks[blockIndex]
    const at = block.indexOf(time)
    block.cached = null
    if (block.times[at] === time) {
      block.prices[at] = price
      return
    }
    block.times.splice(at, 0, time)
    block.prices.splice(at, 0, price)
    if (block.times.length > MAX_BLOCK_SIZE) this.#blocks.splice(blockIndex + 1, 0, block.split())
  }

  remove(time) {
    const blockIndex = this.#blockIndex(time)
    const block = this.#blocks[blockIndex]
    const at = block?.indexOf(time)
    if (!block || block.times[at] !== time) return false
    block.times.splice(at, 1)
    block.prices.splice(at, 1)
    block.cached = null
    if (block.times.length === 0) this.#blocks.splice(blockIndex, 1)
    return true
  }

  stats(from, to) {
    let result = null
    for (let i = this.#blockIndex(from); i < this.#blocks.length; i++) {
      const block = this.#blocks[i]
      if (block.times[0] > to) break
      const isWhole = block.times[0] >= from && block.lastTime <= to
      const end = firstIndex(block.times, time => time > to)
      result = join(result, isWhole ? block.summary : block.range(block.indexOf(from), end))
    }
    return result ? { ...result } : null
  }
}
`,
  },
  wrong: [
    {
      name: 'takes the best gain of the parts but not the gain from one part to the next',
      edits: [
        {
          file: 'src/summary.js',
          find: 'Math.max(left.bestGain, right.bestGain, right.highest - left.lowest)',
          put: 'Math.max(left.bestGain, right.bestGain)',
        },
      ],
    },
    {
      name: 'finds the range quickly but still adds up every entry in it',
      edits: [
        {
          file: 'src/history.js',
          find: 'isWhole ? block.summary : block.range(',
          put: 'isWhole ? block.range(0, block.times.length) : block.range(',
        },
      ],
    },
  ],
}
