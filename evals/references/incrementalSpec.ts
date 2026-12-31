import type { Reference } from './types'

export const incrementalSpecReference: Reference = {
  files: {
    'src/tax.ts': `type Category = 'standard' | 'food' | 'book' | 'service'
type Line = { cents: number; quantity: number; category: Category; discountPercent?: number }
type Invoice = { country: string; business: boolean; vatId?: string; lines: Line[]; shippingCents?: number }

const RATES = new Map<string, Record<Category, number>>([
  ['DE', { standard: 19, food: 7, book: 7, service: 19 }],
  ['AT', { standard: 20, food: 10, book: 5, service: 20 }],
  ['FR', { standard: 20, food: 5.5, book: 5.5, service: 20 }],
])
const MOST_DISCOUNT = 60

const divideHalfUp = (value: number, divisor: number) => Math.floor((value + divisor / 2) / divisor)

function lineNet({ cents, quantity, category, discountPercent = 0 }: Line): number {
  const discount = category === 'service' ? discountPercent : Math.min(discountPercent, MOST_DISCOUNT)
  return divideHalfUp(cents * quantity * (100 - discount), 100)
}

function addShipping(nets: Map<number, number>, shipping: number, standardRate: number): void {
  const total = [...nets.values()].reduce((sum, net) => sum + net, 0)
  if (total === 0) {
    nets.set(standardRate, (nets.get(standardRate) ?? 0) + shipping)
    return
  }
  const shares = [...nets].map(([rate, net]) => ({ rate, net, share: divideHalfUp(shipping * net, total) }))
  const largest = [...shares].sort((a, b) => b.net - a.net || b.rate - a.rate)[0]!
  largest.share += shipping - shares.reduce((sum, { share }) => sum + share, 0)
  for (const { rate, net, share } of shares) nets.set(rate, net + share)
}

export function computeInvoice({ country, business, vatId, lines, shippingCents = 0 }: Invoice) {
  const rates = RATES.get(country)
  if (!rates) throw new Error('Unknown country: ' + country)
  const isFree = business && country !== 'DE' && Boolean(vatId?.startsWith(country))
  const nets = new Map<number, number>()
  for (const line of lines) {
    const rate = isFree ? 0 : rates[line.category]
    nets.set(rate, (nets.get(rate) ?? 0) + lineNet(line))
  }
  if (shippingCents) addShipping(nets, shippingCents, isFree ? 0 : rates.standard)
  const used = [...nets].filter(([, net]) => net !== 0)
  const taxes = used.map(([rate, net]) => [String(rate), divideHalfUp(net * rate * 10, 1000)] as const)
  const netCents = used.reduce((sum, [, net]) => sum + net, 0)
  const taxCents = taxes.reduce((sum, [, tax]) => sum + tax, 0)
  return { netCents, taxCents, totalCents: netCents + taxCents, taxByRate: Object.fromEntries(taxes) }
}
`,
    'src/tax.test.ts': `import { expect, test } from 'bun:test'
import { computeInvoice } from './tax'

test('tax is rounded once per rate', () => {
  const line = { cents: 3, quantity: 1, category: 'standard' as const }
  expect(computeInvoice({ country: 'DE', business: false, lines: [line, line, line] }).taxCents).toBe(2)
})
`,
  },
  wrong: [
    {
      name: 'stops at the first correction of the discount limit',
      edits: [
        {
          file: 'src/tax.ts',
          find: 'MOST_DISCOUNT = 60',
          put: 'MOST_DISCOUNT = 50',
        },
      ],
    },
  ],
}
