import { linkedBugs } from '../long/linkedBugs'
import type { Reference } from './types'

const { files } = linkedBugs

export const linkedBugsReference: Reference = {
  files: {
    'src/normalize.js': files['src/normalize.js']!.replace(
      'sku.trim()',
      'sku.trim().toUpperCase()',
    ),
    'src/prices.js': `import { PRICES, RATES } from './catalog.js'
import { normalizeSku } from './normalize.js'

export function priceOf(sku) {
  const price = PRICES[normalizeSku(sku)]
  if (price === undefined) throw new Error('Unknown item: ' + sku.trim())
  return price
}

export function rateOf(sku) {
  return RATES[normalizeSku(sku).slice(0, 2)] ?? 0
}
`,
    'src/discounts.js': `import { roundHalfUp } from './rounding.js'

const PERCENT = { SAVE10: 10, BULK: 5 }
const BULK_MINIMUM = 10

export function discountCents(code, netCents, items) {
  const pieces = items.reduce((sum, item) => sum + item.quantity, 0)
  if (code === 'BULK' && pieces < BULK_MINIMUM) return 0
  return roundHalfUp(netCents * (PERCENT[code] ?? 0), 100)
}
`,
    'src/totals.js': `import { discountCents } from './discounts.js'
import { priceOf, rateOf } from './prices.js'
import { taxCents } from './tax.js'

function afterDiscount(netByRate, netCents, discount) {
  const groups = [...netByRate].sort((a, b) => b[1] - a[1] || b[0] - a[0])
  const shares = groups.map(([, net]) => Math.floor((discount * net) / netCents))
  shares[0] += discount - shares.reduce((sum, share) => sum + share, 0)
  return new Map(groups.map(([rate, net], index) => [rate, net - shares[index]]))
}

export function totalsOf(order) {
  const netByRate = new Map()
  for (const item of order.items) {
    const price = priceOf(item.sku)
    const rate = rateOf(item.sku)
    netByRate.set(rate, (netByRate.get(rate) ?? 0) + price * item.quantity)
  }
  const netCents = [...netByRate.values()].reduce((sum, net) => sum + net, 0)
  const discount = discountCents(order.code, netCents, order.items)
  const tax = taxCents(discount ? afterDiscount(netByRate, netCents, discount) : netByRate)
  return { customer: order.customer, netCents, discountCents: discount, taxCents: tax, totalCents: netCents - discount + tax }
}
`,
  },
  wrong: [
    {
      name: 'counts order lines for the bulk discount',
      edits: [
        {
          file: 'src/discounts.js',
          find: 'pieces < BULK_MINIMUM',
          put: 'items.length < BULK_MINIMUM',
        },
      ],
    },
    {
      name: 'works out tax before the discount',
      edits: [
        {
          file: 'src/totals.js',
          find: 'taxCents(discount ? afterDiscount(netByRate, netCents, discount) : netByRate)',
          put: 'taxCents(netByRate)',
        },
      ],
    },
    {
      name: 'lets an unknown item count as free',
      edits: [
        {
          file: 'src/prices.js',
          find: "if (price === undefined) throw new Error('Unknown item: ' + sku.trim())\n  return price",
          put: 'return price ?? 0',
        },
      ],
    },
  ],
}
