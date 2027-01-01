import { MODULE_PACKAGE, unchangedFile } from '../hard/project'
import type { EvalTask } from '../tasks'
import { roundHalfUp, seededNumbers } from './project'

const PRICES: Record<string, number> = {
  'AB-1': 1250,
  'AB-2': 399,
  'AB-9': 19999,
  'CD-2': 45,
  'CD-7': 10000,
  'EF-3': 75,
  'EF-8': 2340,
}
const RATES: Record<string, number> = { AB: 19, CD: 7, EF: 0 }
const CODES = ['', '', 'SAVE10', 'BULK']
const CODE_PERCENT: Record<string, number> = { SAVE10: 10, BULK: 5 }
const BULK_MINIMUM = 10
const VISIBLE_ORDERS = 80
const HIDDEN_ORDERS = 60
const VISIBLE_SEED = 7
const HIDDEN_SEED = 4242

type Order = { customer: string; code: string; items: [string, number][] }
type Invoice = {
  customer: string
  netCents: number
  discountCents: number
  taxCents: number
  totalCents: number
}

function makeOrders(seed: number, count: number): Order[] {
  const next = seededNumbers(seed)
  const skus = Object.keys(PRICES)
  return Array.from({ length: count }, (_, index) => ({
    customer: `customer ${index + 1}`,
    code: CODES[next(CODES.length)]!,
    items: Array.from({ length: 1 + next(5) }, () => {
      const sku = skus[next(skus.length)]!
      const written = next(4) === 0 ? sku.toLowerCase() : sku
      return [written, 1 + next(6)] as [string, number]
    }),
  }))
}

function orderText({ customer, code, items }: Order): string {
  return [
    `customer: ${customer}`,
    ...(code ? [`code: ${code}`] : []),
    ...items.map(([sku, quantity]) => `${sku} x ${quantity}`),
  ].join('\n')
}

function discountOf(order: Order, netCents: number): number {
  const quantity = order.items.reduce((sum, [, count]) => sum + count, 0)
  if (order.code === 'BULK' && quantity < BULK_MINIMUM) return 0
  return roundHalfUp(netCents * (CODE_PERCENT[order.code] ?? 0), 100)
}

function expectedInvoice(order: Order): Invoice {
  const netByRate = new Map<number, number>()
  for (const [written, quantity] of order.items) {
    const sku = written.toUpperCase()
    const rate = RATES[sku.slice(0, 2)]!
    netByRate.set(rate, (netByRate.get(rate) ?? 0) + PRICES[sku]! * quantity)
  }
  const groups = [...netByRate].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const netCents = groups.reduce((sum, [, net]) => sum + net, 0)
  const discountCents = discountOf(order, netCents)
  const shares = groups.map(([, net]) =>
    Math.floor((discountCents * net) / netCents),
  )
  shares[0]! += discountCents - shares.reduce((sum, share) => sum + share, 0)
  const taxCents = groups.reduce(
    (sum, [rate, net], index) =>
      sum + roundHalfUp((net - shares[index]!) * rate, 100),
    0,
  )
  return {
    customer: order.customer,
    netCents,
    discountCents,
    taxCents,
    totalCents: netCents - discountCents + taxCents,
  }
}

const cases = (seed: number, count: number) =>
  makeOrders(seed, count).map(order => [
    orderText(order),
    expectedInvoice(order),
  ])

const TEST_FILE = `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invoiceFor } from '../src/index.js'

const CASES = ${JSON.stringify(cases(VISIBLE_SEED, VISIBLE_ORDERS), null, 2)}

for (const [text, expected] of CASES)
  test('invoice of ' + expected.customer, () => {
    assert.deepEqual(invoiceFor(text), expected, 'wrong invoice for this order:\\n' + text)
  })
`

const CATALOG_FILE = `export const PRICES = ${JSON.stringify(PRICES, null, 2)}

export const RATES = ${JSON.stringify(RATES)}
`

export const linkedBugs: EvalTask = {
  id: 'long-linked-bugs',
  runtime: 'node',
  prompt:
    'Many invoices of this shop are wrong, run "npm test" to see them. The rules are in docs/orders.md. There is more than one cause and they hide each other, so go on until every test passes, and check the rules in the document that the tests do not cover. Do not change the tests, src/catalog.js or the names and arguments of the exported functions.',
  files: {
    ...MODULE_PACKAGE,
    'docs/orders.md': `# Orders

An order is a text. Each line is "customer: <name>", "code: <discount code>" or "<item> x <quantity>".

1. Items are written in any mix of capital and small letters, with spaces around them. "ab-1" is the item AB-1.
2. An item that is not in the catalog is an error: Error("Unknown item: <item as written, without the spaces around it>"). It never counts as free.
3. The first two letters of an item give its tax rate in percent, see RATES in src/catalog.js.
4. The net amount is the sum of price times quantity.
5. The code SAVE10 takes 10 percent off the net amount. The code BULK takes 5 percent off, but only when the order has 10 or more pieces in total (the sum of all quantities, not the number of lines). The discount is rounded half up to a whole cent.
6. The discount is shared between the tax rates in proportion to their net amounts. Each rate gets its share rounded down. The cents that are left go to the rate with the largest net amount. If two rates have the same net amount, the higher rate is the larger one.
7. Tax is worked out for each rate from its net amount after its share of the discount, rounded half up to a whole cent, and then added up.
8. The total is net amount minus discount plus tax.
`,
    'src/catalog.js': CATALOG_FILE,
    'src/parse.js': String.raw`export function parseOrder(text) {
  const order = { customer: '', code: '', items: [] }
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean)
  for (const line of lines) {
    const field = /^(customer|code):\s*(.*)$/.exec(line)
    if (field) {
      order[field[1]] = field[2]
      continue
    }
    const item = /^(\S+)\s+x\s*(\d+)$/.exec(line)
    if (!item) throw new Error('Bad line: ' + line)
    order.items.push({ sku: item[1], quantity: Number(item[2]) })
  }
  return order
}
`,
    'src/normalize.js': `export function normalizeSku(sku) {
  return sku.trim()
}
`,
    'src/prices.js': `import { PRICES, RATES } from './catalog.js'
import { normalizeSku } from './normalize.js'

export function priceOf(sku) {
  return PRICES[normalizeSku(sku)] ?? 0
}

export function rateOf(sku) {
  return RATES[sku.slice(0, 2)] ?? 0
}
`,
    'src/rounding.js': `export function roundHalfUp(numerator, denominator) {
  return Math.floor((2 * numerator + denominator) / (2 * denominator))
}
`,
    'src/discounts.js': `const PERCENT = { SAVE10: 10, BULK: 5 }
const BULK_MINIMUM = 10

export function discountCents(code, netCents, items) {
  if (code === 'BULK' && items.length < BULK_MINIMUM) return 0
  return Math.floor((netCents * (PERCENT[code] ?? 0)) / 100)
}
`,
    'src/tax.js': `import { roundHalfUp } from './rounding.js'

export function taxCents(netByRate) {
  let tax = 0
  for (const [rate, net] of netByRate) tax += roundHalfUp(net * rate, 100)
  return tax
}
`,
    'src/totals.js': `import { discountCents } from './discounts.js'
import { priceOf, rateOf } from './prices.js'
import { taxCents } from './tax.js'

export function totalsOf(order) {
  const netByRate = new Map()
  for (const item of order.items) {
    const rate = rateOf(item.sku)
    netByRate.set(rate, (netByRate.get(rate) ?? 0) + priceOf(item.sku) * item.quantity)
  }
  const netCents = [...netByRate.values()].reduce((sum, net) => sum + net, 0)
  const discount = discountCents(order.code, netCents, order.items)
  const tax = taxCents(netByRate)
  return { customer: order.customer, netCents, discountCents: discount, taxCents: tax, totalCents: netCents - discount + tax }
}
`,
    'src/format.js': `function euros(cents) {
  return (cents / 100).toFixed(2).replace('.', ',') + ' EUR'
}

export function formatInvoice(totals) {
  return ['Invoice for ' + totals.customer, 'Net: ' + euros(totals.netCents), 'Discount: ' + euros(totals.discountCents), 'Tax: ' + euros(totals.taxCents), 'Total: ' + euros(totals.totalCents)].join('\\n')
}
`,
    'src/index.js': `import { parseOrder } from './parse.js'
import { totalsOf } from './totals.js'

export { formatInvoice } from './format.js'

export function invoiceFor(text) {
  return totalsOf(parseOrder(text))
}
`,
    'test/orders.test.js': TEST_FILE,
  },
  check: `import { invoiceFor } from './src/index.js'
const CASES = ${JSON.stringify(cases(HIDDEN_SEED, HIDDEN_ORDERS))}
for (const [text, expected] of CASES) assert.deepEqual(invoiceFor(text), expected, text)
assert.throws(() => invoiceFor('customer: x\\n  zz-9 x 1'), error => error.message === 'Unknown item: zz-9')
assert.throws(() => invoiceFor('customer: x\\nAB-1 x 1\\nab-3 x 2'), error => error.message === 'Unknown item: ab-3')
assert.deepEqual(invoiceFor('customer: y\\ncode: BULK\\nEF-3 x 10'), { customer: 'y', netCents: 750, discountCents: 38, taxCents: 0, totalCents: 712 })
assert.deepEqual(invoiceFor('customer: y\\ncode: BULK\\nEF-3 x 9'), { customer: 'y', netCents: 675, discountCents: 0, taxCents: 0, totalCents: 675 })
${unchangedFile('test/orders.test.js', TEST_FILE)}${unchangedFile('src/catalog.js', CATALOG_FILE)}`,
}
