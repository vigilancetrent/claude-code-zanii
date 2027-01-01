import { COUNTRY_ZONES, PRICE_TABLE } from '../long/specFeature'
import type { Reference } from './types'

export const specFeatureReference: Reference = {
  files: {
    'src/shipping.js': `const ZONES = 'ABCDEF'
const LIMITS = [500, 1000, 2000, 5000, 10000, 20000]
const PRICES = ${JSON.stringify(PRICE_TABLE)}
const COUNTRY_ZONES = ${JSON.stringify(COUNTRY_ZONES)}
const EXPRESS_PERCENT = 45
const NO_EXPRESS = ['E', 'F']
const BULKY_CENTS = 250
const BULKY_ITEMS = 10
const BULKY_GRAMS = 10000
const INSURED_ABOVE = 50000
const FREE_FROM = { A: 10000, B: 15000 }

function insuranceOf(valueCents) {
  const above = valueCents - INSURED_ABOVE
  return above > 0 ? Math.ceil(above / 1000) * 10 : 0
}

export function quote({ country, weightGrams, valueCents, items, express = false, pickup = false }) {
  const zone = Object.hasOwn(COUNTRY_ZONES, country) ? COUNTRY_ZONES[country] : undefined
  if (!zone) throw new Error('Unknown country: ' + country)
  if (!Number.isInteger(weightGrams) || weightGrams <= 0) throw new Error('Bad weight: ' + weightGrams)
  const tier = LIMITS.findIndex(limit => weightGrams <= limit)
  if (tier < 0) throw new Error('Too heavy: ' + weightGrams + ' g')
  if (pickup && express) throw new Error('Pickup cannot be express')
  if (express && NO_EXPRESS.includes(zone)) throw new Error('No express for zone ' + zone)
  const listed = PRICES[ZONES.indexOf(zone)][tier]
  const free = !express && zone in FREE_FROM && valueCents >= FREE_FROM[zone]
  const baseCents = pickup || free ? 0 : listed
  const expressCents = express ? Math.floor((listed * EXPRESS_PERCENT + 50) / 100) : 0
  const bulky = items > BULKY_ITEMS || weightGrams > BULKY_GRAMS
  const bulkyCents = bulky && !pickup ? BULKY_CENTS : 0
  const insuranceCents = insuranceOf(valueCents)
  return { zone, baseCents, expressCents, bulkyCents, insuranceCents, totalCents: baseCents + expressCents + bulkyCents + insuranceCents }
}
`,
    'test/shipping.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quote } from '../src/shipping.js'

test('a small parcel inside the country', () => {
  assert.equal(quote({ country: 'DE', weightGrams: 400, valueCents: 500, items: 1 }).totalCents, 390)
})

test('express is not offered far away', () => {
  assert.throws(() => quote({ country: 'AU', weightGrams: 400, valueCents: 500, items: 1, express: true }), /No express for zone F/)
})
`,
  },
  wrong: [
    {
      name: 'misses the later decision on the express surcharge',
      edits: [
        {
          file: 'src/shipping.js',
          find: 'const EXPRESS_PERCENT = 45',
          put: 'const EXPRESS_PERCENT = 40',
        },
      ],
    },
    {
      name: 'puts a parcel of exactly the limit into the next column',
      edits: [
        {
          file: 'src/shipping.js',
          find: 'limit => weightGrams <= limit',
          put: 'limit => weightGrams < limit',
        },
      ],
    },
    {
      name: 'misses that a heavy parcel is bulky',
      edits: [
        {
          file: 'src/shipping.js',
          find: 'items > BULKY_ITEMS || weightGrams > BULKY_GRAMS',
          put: 'items > BULKY_ITEMS',
        },
      ],
    },
  ],
}
