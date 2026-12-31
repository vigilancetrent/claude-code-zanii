import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

const HISTORY = `export class PriceHistory {
  #entries = []

  #find(time) {
    return this.#entries.findIndex(entry => entry.time >= time)
  }

  set(time, price) {
    const at = this.#find(time)
    if (at < 0) this.#entries.push({ time, price })
    else if (this.#entries[at].time === time) this.#entries[at].price = price
    else this.#entries.splice(at, 0, { time, price })
  }

  remove(time) {
    const at = this.#find(time)
    if (at < 0 || this.#entries[at].time !== time) return false
    this.#entries.splice(at, 1)
    return true
  }

  stats(from, to) {
    const prices = this.#entries.filter(entry => entry.time >= from && entry.time <= to).map(entry => entry.price)
    if (prices.length === 0) return null
    let sum = 0
    let lowest = Infinity
    let highest = -Infinity
    let bestGain = 0
    for (const price of prices) {
      sum += price
      lowest = Math.min(lowest, price)
      highest = Math.max(highest, price)
      bestGain = Math.max(bestGain, price - lowest)
    }
    return { count: prices.length, sum, lowest, highest, first: prices[0], last: prices.at(-1), bestGain }
  }
}
`

export const priceHistory: EvalTask = {
  id: 'hard-price-history',
  runtime: 'node',
  prompt:
    'PriceHistory in src/history.js gives right answers but is too slow for real data. Prices arrive out of order, are corrected and removed, and stats is asked for wide and narrow ranges in between. bestGain is the most that somebody could have won by buying at one time in the range and selling at the same or a later time in it. Make it fast: 300,000 calls of set in random order of time, each followed by a call of stats over about half of all entries, and mixed with 60,000 calls of remove, must take less than 10 seconds together on an ordinary laptop. That also holds when set comes in rising or falling order of time. The class, its methods and all results stay exactly the same. Times are finite numbers, also negative ones and fractions, and are not known in advance. Prices are whole numbers. Use no packages.',
  files: {
    ...MODULE_PACKAGE,
    'src/history.js': HISTORY,
    'test/history.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PriceHistory } from '../src/history.js'

test('statistics of a range', () => {
  const history = new PriceHistory()
  for (const [time, price] of [[3, 50], [1, 40], [2, 10], [4, 30]]) history.set(time, price)
  assert.deepEqual(history.stats(1, 3), { count: 3, sum: 100, lowest: 10, highest: 50, first: 40, last: 50, bestGain: 40 })
  assert.equal(history.stats(5, 9), null)
})
`,
  },
  check: String.raw`import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { PriceHistory } from './src/history.js'
const Golden = (() => { ${HISTORY.replace('export class', 'return class')} })()
let seed = 21; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
for (let round = 0; round < 400; round++) {
  const mine = new PriceHistory(); const old = new Golden(); const span = 1 + random(round % 20 === 0 ? 3000 : 25); const steps = round % 20 === 0 ? 2500 : 60
  for (let i = 0; i < steps; i++) { const time = (random(span) - span / 3) / (round % 2 ? 1 : 4); const kind = random(5); if (kind < 2) { const price = random(200) - 60; assert.equal(mine.set(time, price), undefined); old.set(time, price) } else if (kind === 2) assert.equal(mine.remove(time), old.remove(time)); else { const to = time + random(span) - 2; assert.deepEqual(mine.stats(time, to), old.stats(time, to)) } }
  assert.deepEqual(mine.stats(-Infinity, Infinity), old.stats(-Infinity, Infinity))
}
{ const one = new PriceHistory(); const two = new PriceHistory(); one.set(1, 5); assert.equal(two.stats(0, 9), null); assert.equal(one.stats(2, 1), null); assert.deepEqual(one.stats(1, 1), { count: 1, sum: 5, lowest: 5, highest: 5, first: 5, last: 5, bestGain: 0 }); one.set(1, 7); assert.equal(one.stats(0, 2).count, 1); assert.equal(one.remove(1), true); assert.equal(one.remove(1), false); assert.equal(one.stats(0, 2), null) }
writeFileSync('speed.js', "import { PriceHistory } from './src/history.js'\nlet seed = 6; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }\nconst size = 300000; const order = process.argv[2]\nconst timeOf = { random: i => (i * 77773) % size, rising: i => i, falling: i => size - 1 - i }[order]\nconst history = new PriceHistory(); let found = 0\nfor (let i = 0; i < size; i++) { history.set(timeOf(i), (i * 31) % 1009); const from = random(size / 2); found += history.stats(from, from + size / 2) ? 1 : 0; if (i % 5 === 4) history.remove(timeOf(i - 2)) }\nconst { count, first, last, lowest, highest, bestGain } = history.stats(0, size)\nconsole.log(count, lowest, highest, bestGain, first, last, found > 100000)\n")
const want = { random: '240000 0 1008 1008 0 104 true', rising: '240000 0 1008 1008 0 16 true', falling: '240000 0 1008 1008 16 0 true' }
for (const order of ['random', 'rising', 'falling']) { const run = spawnSync('node', ['speed.js', order], { encoding: 'utf8', timeout: 15000 }); assert.equal(run.status, 0, 'error: too slow or stopped with ' + order + ' ' + run.stderr.slice(0, 200)); const result = run.stdout.trim(); assert.equal(result.split(' ').slice(0, 4).join(' '), want[order].split(' ').slice(0, 4).join(' '), order); if (order !== 'random') assert.equal(result, want[order], order) }`,
}
