import type { Reference } from './types'

export const pricingRefactorReference: Reference = {
  files: {
    'src/engine.js': `const TAX_PERCENT = 19
const REDUCED_TAX_PERCENT = 7

const percentOf = (amount, percent) => (amount * percent) / 100
const taxPercent = line => (line.reduced ? REDUCED_TAX_PERCENT : TAX_PERCENT)

function acceptedLines(lines, policy) {
  if (lines.length === 0 && policy.needsLines) throw new Error('Empty order')
  if (policy.skipsBadLines) return lines.filter(line => line.quantity >= policy.minQuantity)
  const bad = lines.find(line => line.quantity < policy.minQuantity)
  if (bad) throw new Error('Bad quantity: ' + bad.sku)
  return lines
}

function pricedLines(lines, policy, couponPercent) {
  const seen = new Map()
  return lines.map(line => {
    const units = (seen.get(line.sku) ?? 0) + line.quantity
    if (policy.addsUpUnits) seen.set(line.sku, units)
    const tier = policy.tiers.find(({ from }) => units >= from)
    const full = line.cents * line.quantity
    const amount = tier ? policy.roundTier(full * tier.factor) : full
    const discount = policy.couponOnLines ? Math.floor(percentOf(amount, couponPercent)) : 0
    return { amount: amount - discount, percent: taxPercent(line) }
  })
}

function taxPerLine(lines, round) {
  return lines.reduce((sum, line) => sum + round(percentOf(line.amount, line.percent)), 0)
}

function taxPerRate(lines, round) {
  const nets = new Map()
  for (const { amount, percent } of lines) nets.set(percent, (nets.get(percent) ?? 0) + amount)
  return [...nets].reduce((sum, [percent, net]) => sum + round(percentOf(net, percent)), 0)
}

export function priceOrder(order, policy) {
  const couponPercent = policy.coupons[order.coupon] ?? 0
  const lines = pricedLines(acceptedLines(order.lines, policy), policy, couponPercent)
  const net = lines.reduce((sum, line) => sum + line.amount, 0)
  const sumTax = policy.taxByRate ? taxPerRate : taxPerLine
  const tax = policy.allowsTaxFree && order.taxFree ? 0 : sumTax(lines, policy.roundTax)
  const shipping = policy.shipping(net, order)
  let total = net + tax + shipping
  if (!policy.couponOnLines) total -= Math.floor(percentOf(total, couponPercent))
  if (order.cash && policy.cashStep) total = Math.round(total / policy.cashStep) * policy.cashStep
  return { net, tax, shipping, total }
}
`,
    'src/web.js': `import { priceOrder } from './engine.js'

const POLICY = {
  needsLines: true,
  minQuantity: 1,
  tiers: [{ from: 10, factor: 0.95 }],
  roundTier: Math.round,
  coupons: { SPRING: 10, VIP: 15 },
  couponOnLines: true,
  roundTax: Math.round,
  shipping: net => (net >= 5000 ? 0 : 490),
}

export const webTotal = order => priceOrder(order, POLICY)
`,
    'src/store.js': `import { priceOrder } from './engine.js'

const POLICY = {
  needsLines: true,
  minQuantity: 0,
  tiers: [{ from: 11, factor: 0.95 }],
  roundTier: Math.floor,
  coupons: { SPRING: 10, LOCAL: 5 },
  taxByRate: true,
  roundTax: Math.round,
  shipping: () => 0,
  cashStep: 5,
}

export const storeTotal = order => priceOrder(order, POLICY)
`,
    'src/partner.js': `import { priceOrder } from './engine.js'

const POLICY = {
  skipsBadLines: true,
  minQuantity: 1,
  addsUpUnits: true,
  tiers: [
    { from: 100, factor: 0.8 },
    { from: 10, factor: 0.95 },
  ],
  roundTier: Math.round,
  coupons: {},
  allowsTaxFree: true,
  roundTax: Math.ceil,
  shipping: (net, order) => (order.lines.length > 3 ? 990 : 490),
}

export const partnerTotal = order => priceOrder(order, POLICY)
`,
  },
  wrong: [
    {
      name: 'gives the shop the same quantity limit as the others',
      edits: [{ file: 'src/store.js', find: 'from: 11', put: 'from: 10' }],
    },
    {
      name: 'counts partner units for each line alone',
      edits: [
        { file: 'src/partner.js', find: '  addsUpUnits: true,\n', put: '' },
      ],
    },
  ],
}
