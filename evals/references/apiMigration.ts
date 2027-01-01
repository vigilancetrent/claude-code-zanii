import { featureFiles } from '../long/apiMigration'
import type { Reference } from './types'

export const apiMigrationReference: Reference = {
  files: {
    'src/money.js': String.raw`function isOptions(value) {
  return typeof value === 'object' && value !== null
}

export function formatAmount(options) {
  if (!isOptions(options)) throw new TypeError('formatAmount needs an options object')
  const { cents, currency = 'EUR', locale = 'de' } = options
  const sign = cents < 0 ? '-' : ''
  const whole = String(Math.floor(Math.abs(cents) / 100))
  const fraction = String(Math.abs(cents) % 100).padStart(2, '0')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'de' ? '.' : ',')
  const number = sign + grouped + (locale === 'de' ? ',' : '.') + fraction
  return locale === 'de' ? number + ' ' + currency : currency + ' ' + number
}

export function parseAmount(text, options = {}) {
  if (!isOptions(options)) throw new TypeError('parseAmount needs an options object')
  const { locale = 'de', currency = 'EUR' } = options
  const clean = locale === 'de' ? text.replaceAll('.', '').replace(',', '.') : text.replaceAll(',', '')
  const value = Number(clean)
  if (clean.trim() === '' || !Number.isFinite(value)) throw new Error('Bad amount: ' + text)
  return { cents: Math.round(value * 100), currency }
}
`,
    'src/legacy/euro.js': `import { formatAmount, parseAmount } from '../money.js'

export const euro = cents => formatAmount({ cents, currency: 'EUR', locale: 'de' })

export const dollarCents = text => parseAmount(text, { locale: 'en' }).cents
`,
    ...featureFiles('new'),
    'test/money.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dollarCents, euro } from '../src/legacy/euro.js'
import { formatAmount, parseAmount } from '../src/money.js'

test('amounts are written for people', () => {
  assert.equal(formatAmount({ cents: 123456 }), '1.234,56 EUR')
  assert.equal(formatAmount({ cents: -5, currency: 'USD', locale: 'en' }), 'USD -0.05')
  assert.equal(euro(99), '0,99 EUR')
})

test('amounts are read', () => {
  assert.deepEqual(parseAmount('1.234,56'), { cents: 123456, currency: 'EUR' })
  assert.equal(parseAmount('1,234.5', { locale: 'en' }).cents, 123450)
  assert.equal(dollarCents('2.50'), 250)
  assert.throws(() => parseAmount('abc'), /Bad amount: abc/)
})
`,
  },
  wrong: [
    {
      name: 'lets an old call of formatAmount go on unseen',
      edits: [
        {
          file: 'src/money.js',
          find: "if (!isOptions(options)) throw new TypeError('formatAmount needs an options object')\n  const { cents, currency = 'EUR', locale = 'de' } = options",
          put: "const { cents, currency = 'EUR', locale = 'de' } = isOptions(options) ? options : { cents: options }",
        },
      ],
    },
    {
      name: 'one caller adds the new result object to a number',
      edits: [
        {
          file: 'src/features/feature09.js',
          find: "').cents + cents",
          put: "') + cents",
        },
      ],
    },
  ],
}
