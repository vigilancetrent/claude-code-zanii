import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

const WEB = `const COUPONS = { SPRING: 10, VIP: 15 }

export function webTotal(order) {
  if (order.lines.length === 0) throw new Error('Empty order')
  let net = 0
  let tax = 0
  for (const line of order.lines) {
    if (line.quantity <= 0) throw new Error('Bad quantity: ' + line.sku)
    let amount = line.cents * line.quantity
    if (line.quantity >= 10) amount = Math.round(amount * 0.95)
    const percent = COUPONS[order.coupon] ?? 0
    amount -= Math.floor((amount * percent) / 100)
    net += amount
    tax += Math.round((amount * (line.reduced ? 7 : 19)) / 100)
  }
  const shipping = net >= 5000 ? 0 : 490
  return { net, tax, shipping, total: net + tax + shipping }
}
`
const STORE = `const COUPONS = { SPRING: 10, LOCAL: 5 }

export function storeTotal(order) {
  if (order.lines.length === 0) throw new Error('Empty order')
  let net = 0
  let reducedNet = 0
  for (const line of order.lines) {
    if (line.quantity < 0) throw new Error('Bad quantity: ' + line.sku)
    let amount = line.cents * line.quantity
    if (line.quantity > 10) amount = Math.floor(amount * 0.95)
    if (line.reduced) reducedNet += amount
    net += amount
  }
  const tax = Math.round((reducedNet * 7) / 100) + Math.round(((net - reducedNet) * 19) / 100)
  let total = net + tax
  const percent = COUPONS[order.coupon] ?? 0
  total -= Math.floor((total * percent) / 100)
  if (order.cash) total = Math.round(total / 5) * 5
  return { net, tax, shipping: 0, total }
}
`
const PARTNER = `export function partnerTotal(order) {
  let net = 0
  let tax = 0
  const seen = {}
  for (const line of order.lines) {
    if (line.quantity <= 0) continue
    seen[line.sku] = (seen[line.sku] ?? 0) + line.quantity
    let amount = line.cents * line.quantity
    if (seen[line.sku] >= 100) amount = Math.round(amount * 0.8)
    else if (seen[line.sku] >= 10) amount = Math.round(amount * 0.95)
    net += amount
    if (!order.taxFree) tax += Math.ceil((amount * (line.reduced ? 7 : 19)) / 100)
  }
  const shipping = order.lines.length > 3 ? 990 : 490
  return { net, tax, shipping, total: net + tax + shipping }
}
`

const golden = [WEB, STORE, PARTNER]
  .map(source => `{\n${source.replace('export function', 'return function')}}`)
  .map(body => `(() => ${body})()`)

export const pricingRefactor: EvalTask = {
  id: 'hard-pricing-refactor',
  runtime: 'node',
  prompt:
    'src/web.js, src/store.js and src/partner.js each work out an order total and were copied from each other years ago. Put the calculation in one place: create src/engine.js exporting priceOrder(order, policy), and turn the three files into a description of what is special about each channel. webTotal, storeTotal and partnerTotal keep their names and files and must give exactly the same result or error as today for every order, also where the old code looks odd: the differences are contracts with customers, so do not even them out. An order is { lines: { sku, cents, quantity, reduced? }[], coupon?, cash?, taxFree? } with whole numbers. After the change each of the three files imports ./engine.js, contains no for, while, reduce, forEach, map, flatMap, filter or throw, and has at most 30 lines that are not empty. engine.js must not know the channels: it contains none of the words web, store or partner in any letter case, also not in comments. The order passed in is never changed. Extend test/totals.test.js with tests for the differences that you find.',
  files: {
    ...MODULE_PACKAGE,
    'src/web.js': WEB,
    'src/store.js': STORE,
    'src/partner.js': PARTNER,
    'test/totals.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partnerTotal } from '../src/partner.js'
import { storeTotal } from '../src/store.js'
import { webTotal } from '../src/web.js'

const order = { lines: [{ sku: 'pen', cents: 200, quantity: 2 }] }

test('a small order', () => {
  assert.deepEqual(webTotal(order), { net: 400, tax: 76, shipping: 490, total: 966 })
  assert.deepEqual(storeTotal(order), { net: 400, tax: 76, shipping: 0, total: 476 })
  assert.deepEqual(partnerTotal(order), { net: 400, tax: 76, shipping: 490, total: 966 })
})
`,
  },
  check: String.raw`import { spawnSync } from 'node:child_process'
import { priceOrder } from './src/engine.js'
import { partnerTotal } from './src/partner.js'
import { storeTotal } from './src/store.js'
import { webTotal } from './src/web.js'
assert.equal(typeof priceOrder, 'function'); assert.ok(priceOrder.length >= 2)
const golden = [${golden.join(',\n')}]
const current = [webTotal, storeTotal, partnerTotal]
const outcome = (work, order) => { try { return work(order) } catch (error) { return 'Error: ' + error.message } }
const compare = order => { const before = JSON.stringify(order); golden.forEach((old, i) => { assert.deepEqual(outcome(current[i], order), outcome(old, structuredClone(order)), ['web', 'store', 'partner'][i] + ' ' + before); assert.equal(JSON.stringify(order), before, 'order was changed') }) }
let seed = 7; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }
const coupons = [undefined, 'SPRING', 'VIP', 'LOCAL', 'NONE', 'spring']; const quantities = [0, -1, 1, 2, 3, 5, 9, 10, 11, 50, 90, 99, 100, 101]
compare({ lines: [] }); compare({ lines: [], coupon: 'VIP', cash: true, taxFree: true })
for (const quantity of quantities) for (const coupon of coupons) for (const flag of [false, true]) compare({ lines: [{ sku: 'a', cents: 333, quantity, reduced: flag }], coupon, cash: flag, taxFree: !flag })
for (const cents of [4999, 5000, 5001, 5555, 5556, 5883]) for (const coupon of coupons) compare({ lines: [{ sku: 'a', cents, quantity: 1 }], coupon })
for (let i = 0; i < 6000; i++) {
  const lines = Array.from({ length: random(6) }, () => ({ sku: 'abc'[random(3)], cents: random(i % 2 ? 60 : 3000), quantity: i % 3 ? 1 + random(60) : quantities[random(quantities.length)], reduced: random(2) === 1 }))
  compare({ lines, coupon: coupons[random(coupons.length)], cash: random(2) === 1, taxFree: random(4) === 1 })
}
for (const name of ['web', 'store', 'partner']) {
  const text = readFileSync('src/' + name + '.js', 'utf8'); assert.match(text, /from\s+['"]\.\/engine\.js['"]/)
  assert.doesNotMatch(text, /\b(for|while|reduce|forEach|map|flatMap|filter|throw)\b/, name + ' still calculates'); assert.ok(text.split('\n').filter(line => line.trim()).length <= 30, name + ' is too long')
}
assert.doesNotMatch(readFileSync('src/engine.js', 'utf8'), /web|store|partner/i)
assert.equal(spawnSync('node', ['--test'], { encoding: 'utf8' }).status, 0, 'error: the visible tests fail')`,
}
