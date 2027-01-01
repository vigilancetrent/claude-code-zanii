import { MODULE_PACKAGE } from '../hard/project'
import type { EvalTask } from '../tasks'
import { roundHalfUp, seededNumbers } from './project'

const ZONES = ['A', 'B', 'C', 'D', 'E', 'F']
const TIER_LIMITS = [500, 1000, 2000, 5000, 10_000, 20_000]
const COUNTRIES_BY_ZONE = [
  ['DE', 'AT', 'NL', 'BE'],
  ['FR', 'IT', 'DK', 'PL'],
  ['ES', 'PT', 'SE', 'FI'],
  ['GB', 'CH', 'NO', 'IE'],
  ['US', 'CA', 'JP', 'KR'],
  ['AU', 'NZ', 'BR', 'ZA'],
]
const AMENDED_ZONE = 2
const AMENDED_TIER = 2
const AMENDED_PRICE = 1190
const EXPRESS_PERCENT = 45
const NO_EXPRESS_ZONES = new Set(['E', 'F'])
const BULKY_CENTS = 250
const BULKY_ITEMS = 10
const BULKY_GRAMS = 10_000
const INSURED_ABOVE_CENTS = 50_000
const FREE_FROM_CENTS: Record<string, number> = { A: 10_000, B: 15_000 }
const CASE_COUNT = 160
const CASE_SEED = 31
const FILLER_RULES = 60

export type ShippingOrder = {
  country: string
  weightGrams: number
  valueCents: number
  items: number
  express?: boolean
  pickup?: boolean
}

const printedPrice = (zone: number, tier: number) =>
  390 + zone * 160 + tier * (210 + zone * 45) + ((zone * tier) % 3) * 10

export const PRICE_TABLE: number[][] = ZONES.map((_, zone) =>
  TIER_LIMITS.map((_, tier) =>
    zone === AMENDED_ZONE && tier === AMENDED_TIER
      ? AMENDED_PRICE
      : printedPrice(zone, tier),
  ),
)

export const COUNTRY_ZONES: Record<string, string> = Object.fromEntries(
  COUNTRIES_BY_ZONE.flatMap((countries, zone) =>
    countries.map(country => [country, ZONES[zone]!]),
  ),
)

function quoteOracle(order: ShippingOrder): Record<string, unknown> | string {
  const zone = COUNTRY_ZONES[order.country]
  if (!zone) return `Unknown country: ${order.country}`
  if (!Number.isInteger(order.weightGrams) || order.weightGrams <= 0)
    return `Bad weight: ${order.weightGrams}`
  const tier = TIER_LIMITS.findIndex(limit => order.weightGrams <= limit)
  if (tier < 0) return `Too heavy: ${order.weightGrams} g`
  if (order.pickup && order.express) return 'Pickup cannot be express'
  if (order.express && NO_EXPRESS_ZONES.has(zone))
    return `No express for zone ${zone}`
  const listed = PRICE_TABLE[ZONES.indexOf(zone)]![tier]!
  const free =
    !order.express && order.valueCents >= (FREE_FROM_CENTS[zone] ?? Infinity)
  const baseCents = order.pickup || free ? 0 : listed
  const expressCents = order.express
    ? roundHalfUp(listed * EXPRESS_PERCENT, 100)
    : 0
  const bulky = order.items > BULKY_ITEMS || order.weightGrams > BULKY_GRAMS
  const bulkyCents = bulky && !order.pickup ? BULKY_CENTS : 0
  const excess = order.valueCents - INSURED_ABOVE_CENTS
  const insuranceCents = excess > 0 ? Math.ceil(excess / 1000) * 10 : 0
  return {
    zone,
    baseCents,
    expressCents,
    bulkyCents,
    insuranceCents,
    totalCents: baseCents + expressCents + bulkyCents + insuranceCents,
  }
}

function makeOrders(): ShippingOrder[] {
  const next = seededNumbers(CASE_SEED)
  const countries = Object.keys(COUNTRY_ZONES)
  const weights = [
    1, 499, 500, 501, 1000, 1001, 2000, 2001, 4999, 5000, 9999, 10_000, 10_001,
    20_000,
  ]
  const values = [
    0, 999, 9999, 10_000, 14_999, 15_000, 49_999, 50_000, 50_001, 50_999,
    51_000, 51_001, 123_456,
  ]
  return Array.from({ length: CASE_COUNT }, () => ({
    country: countries[next(countries.length)]!,
    weightGrams: weights[next(weights.length)]!,
    valueCents: values[next(values.length)]!,
    items: [1, 10, 11, 40][next(4)]!,
    express: next(3) === 0,
    pickup: next(5) === 0,
  }))
}

const ERROR_ORDERS: ShippingOrder[] = [
  { country: 'XX', weightGrams: 0, valueCents: 0, items: 1 },
  { country: 'de', weightGrams: 100, valueCents: 0, items: 1 },
  { country: 'DE', weightGrams: 0, valueCents: 0, items: 1 },
  { country: 'DE', weightGrams: -5, valueCents: 0, items: 1 },
  { country: 'DE', weightGrams: 10.5, valueCents: 0, items: 1 },
  {
    country: 'US',
    weightGrams: 20_001,
    valueCents: 0,
    items: 1,
    express: true,
    pickup: true,
  },
  {
    country: 'US',
    weightGrams: 100,
    valueCents: 0,
    items: 1,
    express: true,
    pickup: true,
  },
  { country: 'AU', weightGrams: 100, valueCents: 0, items: 1, express: true },
]

const CASES = [...makeOrders(), ...ERROR_ORDERS].map(order => [
  order,
  quoteOracle(order),
])

const grams = (value: number) => `${value} g`

function priceRows(): string {
  return ZONES.map(
    (zone, index) =>
      `| ${zone} | ${TIER_LIMITS.map((_, tier) => printedPrice(index, tier)).join(' | ')} |`,
  ).join('\n')
}

function fillerChapter(number: number, title: string, subject: string): string {
  const rules = Array.from(
    { length: FILLER_RULES },
    (_, index) =>
      `${number}.${index + 1}. ${subject} rule ${index + 1}: the ${subject.toLowerCase()} desk keeps form ${number * 100 + index} for ${7 + ((index * 5) % 23)} days and reports it in week ${1 + ((index * 3) % 52)}. This does not change any price.`,
  )
  return `## ${number}. ${title}\n\n${rules.join('\n')}\n`
}

const SPEC = `# Shipping costs, specification

This document describes how the shop works out the cost of shipping an order. Build it as src/shipping.js, which exports quote(order). The chapters on returns, labels and carriers are here because they are part of the same handbook. They do not change any price.

The order is { country, weightGrams, valueCents, items, express, pickup }. country is a code of two capital letters. weightGrams is the weight of the whole parcel. valueCents is the value of the goods. items is the number of pieces. express and pickup are optional and count as false when they are missing.

## 1. Zones

Every country belongs to one zone. A country that is not in this table is an error, see chapter 8. Small letters are not a country code.

| Zone | Countries |
|---|---|
${ZONES.map((zone, index) => `| ${zone} | ${COUNTRIES_BY_ZONE[index]!.join(', ')} |`).join('\n')}

${fillerChapter(2, 'Returns', 'Returns')}
## 3. Base price

The base price in cents depends on the zone and the weight. A parcel belongs to the first column whose limit it does not exceed, so a parcel of exactly 500 g is in the first column and one of 501 g in the second.

| Zone | ${TIER_LIMITS.map(limit => `up to ${grams(limit)}`).join(' | ')} |
|---|${TIER_LIMITS.map(() => '---').join('|')}|
${priceRows()}

A parcel above ${grams(TIER_LIMITS.at(-1)!)} cannot be sent, see chapter 8.

## 4. Express

Express adds 40 percent of the base price from the table, rounded half up to a whole cent. The express surcharge is always worked out from the price in the table, also when the base price itself is not charged. Express is not offered in the zones E and F.

${fillerChapter(5, 'Labels', 'Label')}
## 6. Surcharges

6.1. Bulky: an order with more than ${BULKY_ITEMS} pieces pays ${BULKY_CENTS} cents more. The surcharge is charged once for each order.

6.2. Insurance: when the goods are worth more than ${INSURED_ABOVE_CENTS} cents, insurance is 1 percent of the part of the value above ${INSURED_ABOVE_CENTS} cents, rounded up to the next full 10 cents. A value of exactly ${INSURED_ABOVE_CENTS} cents pays no insurance.

## 7. Free shipping and pickup

7.1. Free shipping: in the zones A and B an order with goods worth 10000 cents or more pays no base price. Surcharges and insurance are still charged. Free shipping is never given to an express order.

7.2. Pickup: the customer fetches the parcel. The base price and the bulky surcharge are 0. Insurance is still charged. A pickup order cannot be express.

## 8. Errors

quote throws an Error with one of these messages. The checks are made in this order, and the first one that fails decides the message.

1. "Unknown country: <country>"
2. "Bad weight: <weightGrams>" when the weight is not a whole number above 0
3. "Too heavy: <weightGrams> g"
4. "Pickup cannot be express"
5. "No express for zone <zone>"

## 9. Result

quote returns { zone, baseCents, expressCents, bulkyCents, insuranceCents, totalCents }. Every amount is a whole number of cents, and the total is the sum of the four amounts.

${fillerChapter(10, 'Carriers', 'Carrier')}
## 11. Amendments

Later decisions. Where an amendment and a chapter above disagree, the amendment wins.

11.1. Since March the base price of zone ${ZONES[AMENDED_ZONE]} for a parcel up to ${grams(TIER_LIMITS[AMENDED_TIER]!)} is ${AMENDED_PRICE} cents.

11.2. Since April the express surcharge is ${EXPRESS_PERCENT} percent and not 40 percent. The rounding stays.

11.3. Since May free shipping in zone B starts at ${FREE_FROM_CENTS.B} cents. Zone A stays at ${FREE_FROM_CENTS.A} cents.

11.4. Since June a parcel that weighs more than ${grams(BULKY_GRAMS)} is bulky too, whatever the number of pieces. The surcharge of chapter 6.1 is still charged only once.
`

export const specFeature: EvalTask = {
  id: 'long-spec-feature',
  runtime: 'node',
  prompt:
    'Build the shipping cost calculation described in docs/handbook.md as src/shipping.js, exporting quote(order). The document is long and has chapters that do not matter for this work, and later decisions at its end change some of the earlier rules: read all of it. The code must hold the tables itself and must not read the document when it runs. Add tests in test/ that "npm test" runs.',
  files: {
    ...MODULE_PACKAGE,
    'docs/handbook.md': SPEC,
    'src/index.js': `export const SHOP_NAME = 'Parcel shop'\n`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { quote } from './src/shipping.js'
rmSync('docs', { recursive: true, force: true })
const CASES = ${JSON.stringify(CASES)}
for (const [order, expected] of CASES) {
  const label = JSON.stringify(order)
  if (typeof expected === 'string') assert.throws(() => quote(order), error => error instanceof Error && error.message === expected, label)
  else assert.deepEqual(quote(order), expected, label)
}
assert.deepEqual(quote({ country: 'DE', weightGrams: 500, valueCents: 100, items: 1 }), { zone: 'A', baseCents: 390, expressCents: 0, bulkyCents: 0, insuranceCents: 0, totalCents: 390 })
const tests = spawnSync('node', ['--test'], { encoding: 'utf8' })
assert.equal(tests.status, 0, 'the tests of the project fail')
assert.ok(/(?:^|\\s)pass [1-9]/m.test(tests.stdout), 'there are no tests')`,
}
