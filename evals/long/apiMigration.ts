import { MODULE_PACKAGE } from '../hard/project'
import type { EvalTask } from '../tasks'

const FEATURE_COUNT = 24
const VARIANT_COUNT = 6
const SAMPLE_CENTS = [0, 5, 123456, -99]

export type MoneyApi = 'old' | 'new'

function formatAmount(cents: number, currency = 'EUR', locale = 'de'): string {
  const sign = cents < 0 ? '-' : ''
  const whole = String(Math.floor(Math.abs(cents) / 100))
  const fraction = String(Math.abs(cents) % 100).padStart(2, '0')
  const grouped = whole.replace(
    /\B(?=(\d{3})+(?!\d))/g,
    locale === 'de' ? '.' : ',',
  )
  const number = sign + grouped + (locale === 'de' ? ',' : '.') + fraction
  return locale === 'de' ? `${number} ${currency}` : `${currency} ${number}`
}

function parseAmount(text: string, locale = 'de'): number {
  const clean =
    locale === 'de'
      ? text.replaceAll('.', '').replace(',', '.')
      : text.replaceAll(',', '')
  return Math.round(Number(clean) * 100)
}

const EXPECTED_BY_VARIANT: ((cents: number, index: number) => unknown)[] = [
  (cents, index) => `Total ${formatAmount(cents + index)}`,
  cents => formatAmount(cents * 2, 'USD', 'en'),
  cents => [cents, -cents].map(value => formatAmount(value, 'GBP')).join(' | '),
  (cents, index) => parseAmount(`1.234,${10 + index}`) + cents,
  (cents, index) => `${formatAmount(cents, 'EUR', 'de')} #${index}`,
  (cents, index) =>
    formatAmount(parseAmount(`1,234.${10 + index}`, 'en') + cents, 'USD', 'en'),
]

const OLD_BODIES: ((index: number) => string)[] = [
  index =>
    `import { formatAmount } from '../money.js'\n\nexport function run(cents) {\n  return 'Total ' + formatAmount(cents + ${index})\n}\n`,
  () =>
    `import * as money from '../money.js'\n\nexport function run(cents) {\n  return money.formatAmount(cents * 2, 'USD', 'en')\n}\n`,
  () =>
    `import { formatAmount as show } from '../money.js'\n\nexport function run(cents) {\n  return [cents, -cents].map(value => show(value, 'GBP')).join(' | ')\n}\n`,
  index =>
    `import { parseAmount } from '../money.js'\n\nexport function run(cents) {\n  return parseAmount('1.234,${10 + index}') + cents\n}\n`,
  index =>
    `import { euro } from '../legacy/euro.js'\n\nexport function run(cents) {\n  return euro(cents) + ' #${index}'\n}\n`,
  index =>
    `import { formatAmount, parseAmount } from '../money.js'\n\nexport function run(cents) {\n  return formatAmount(parseAmount('1,234.${10 + index}', 'en') + cents, 'USD', 'en')\n}\n`,
]

const NEW_BODIES: ((index: number) => string)[] = [
  index =>
    OLD_BODIES[0]!(index).replace(
      `formatAmount(cents + ${index})`,
      `formatAmount({ cents: cents + ${index} })`,
    ),
  index =>
    OLD_BODIES[1]!(index).replace(
      "(cents * 2, 'USD', 'en')",
      "({ cents: cents * 2, currency: 'USD', locale: 'en' })",
    ),
  index =>
    OLD_BODIES[2]!(index).replace(
      "show(value, 'GBP')",
      "show({ cents: value, currency: 'GBP' })",
    ),
  index => OLD_BODIES[3]!(index).replace("') + cents", "').cents + cents"),
  index => OLD_BODIES[4]!(index),
  index =>
    OLD_BODIES[5]!(index)
      .replace(", 'en') + cents", ", { locale: 'en' }).cents + cents")
      .replace(
        "formatAmount(parseAmount('1,234",
        "formatAmount({ cents: parseAmount('1,234",
      )
      .replace(", 'USD', 'en')", ", currency: 'USD', locale: 'en' })"),
]

const featureName = (index: number) =>
  `src/features/feature${String(index).padStart(2, '0')}.js`

export function featureFiles(api: MoneyApi): Record<string, string> {
  const bodies = api === 'old' ? OLD_BODIES : NEW_BODIES
  return Object.fromEntries(
    Array.from({ length: FEATURE_COUNT }, (_, index) => [
      featureName(index),
      bodies[index % VARIANT_COUNT]!(index),
    ]),
  )
}

const EXPECTED = Array.from({ length: FEATURE_COUNT }, (_, index) =>
  SAMPLE_CENTS.map(cents =>
    EXPECTED_BY_VARIANT[index % VARIANT_COUNT]!(cents, index),
  ),
)

export const apiMigration: EvalTask = {
  id: 'long-api-migration',
  runtime: 'node',
  prompt:
    'Move src/money.js to the new interface described in docs/money-v2.md, and update every place in src and test that uses it, so that each exported function of every other file keeps its name, its arguments and its results. There are many callers and they use the module in different ways, find all of them. "npm test" must pass at the end.',
  files: {
    ...MODULE_PACKAGE,
    'docs/money-v2.md': `# Money, version 2

The functions of src/money.js take an options object from now on. The results for people stay the same.

## formatAmount

Old: formatAmount(cents, currency = 'EUR', locale = 'de')

New: formatAmount({ cents, currency = 'EUR', locale = 'de' })

The text it returns does not change. A call with anything but an object as the first argument throws TypeError("formatAmount needs an options object"), so that an old call cannot go on unseen.

## parseAmount

Old: parseAmount(text, locale = 'de') returns the cents as a number.

New: parseAmount(text, { locale = 'de', currency = 'EUR' } = {}) returns { cents, currency }.

A call with a string as the second argument throws TypeError("parseAmount needs an options object"). A text that is not an amount still throws Error("Bad amount: <text>").

## Callers

Every caller in src moves to the new interface. Their own exported functions keep their names, arguments and results: a function that returned a number of cents still returns a number.
`,
    'src/money.js': String.raw`export function formatAmount(cents, currency = 'EUR', locale = 'de') {
  const sign = cents < 0 ? '-' : ''
  const whole = String(Math.floor(Math.abs(cents) / 100))
  const fraction = String(Math.abs(cents) % 100).padStart(2, '0')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'de' ? '.' : ',')
  const number = sign + grouped + (locale === 'de' ? ',' : '.') + fraction
  return locale === 'de' ? number + ' ' + currency : currency + ' ' + number
}

export function parseAmount(text, locale = 'de') {
  const clean = locale === 'de' ? text.replaceAll('.', '').replace(',', '.') : text.replaceAll(',', '')
  const value = Number(clean)
  if (clean.trim() === '' || !Number.isFinite(value)) throw new Error('Bad amount: ' + text)
  return Math.round(value * 100)
}
`,
    'src/legacy/euro.js': `import { formatAmount, parseAmount } from '../money.js'

export const euro = cents => formatAmount(cents, 'EUR', 'de')

export const dollarCents = text => parseAmount(text, 'en')
`,
    ...featureFiles('old'),
    'test/money.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dollarCents, euro } from '../src/legacy/euro.js'
import { formatAmount, parseAmount } from '../src/money.js'

test('amounts are written for people', () => {
  assert.equal(formatAmount(123456), '1.234,56 EUR')
  assert.equal(formatAmount(-5, 'USD', 'en'), 'USD -0.05')
  assert.equal(euro(99), '0,99 EUR')
})

test('amounts are read', () => {
  assert.equal(parseAmount('1.234,56'), 123456)
  assert.equal(parseAmount('1,234.5', 'en'), 123450)
  assert.equal(dollarCents('2.50'), 250)
  assert.throws(() => parseAmount('abc'), /Bad amount: abc/)
})
`,
  },
  check: `import { spawnSync } from 'node:child_process'
import { dollarCents, euro } from './src/legacy/euro.js'
import { formatAmount, parseAmount } from './src/money.js'
assert.equal(formatAmount({ cents: 123456 }), '1.234,56 EUR'); assert.equal(formatAmount({ cents: -5, currency: 'USD', locale: 'en' }), 'USD -0.05'); assert.equal(formatAmount({ cents: 100000, currency: 'GBP' }), '1.000,00 GBP')
for (const old of [123456, '5', undefined, null]) assert.throws(() => formatAmount(old, 'EUR'), error => error instanceof TypeError && error.message === 'formatAmount needs an options object')
assert.deepEqual(parseAmount('1.234,56'), { cents: 123456, currency: 'EUR' }); assert.deepEqual(parseAmount('1,234.5', { locale: 'en', currency: 'USD' }), { cents: 123450, currency: 'USD' }); assert.deepEqual(parseAmount('7', { locale: 'en' }), { cents: 700, currency: 'EUR' })
assert.throws(() => parseAmount('1', 'en'), error => error instanceof TypeError && error.message === 'parseAmount needs an options object')
assert.throws(() => parseAmount('abc'), error => error.message === 'Bad amount: abc'); assert.throws(() => parseAmount(' ', { locale: 'en' }), error => error.message === 'Bad amount:  ')
assert.equal(euro(99), '0,99 EUR'); assert.equal(dollarCents('2.50'), 250)
const EXPECTED = ${JSON.stringify(EXPECTED)}
const SAMPLE_CENTS = ${JSON.stringify(SAMPLE_CENTS)}
for (const [index, results] of EXPECTED.entries()) {
  const name = './src/features/feature' + String(index).padStart(2, '0') + '.js'
  const { run } = await import(name)
  SAMPLE_CENTS.forEach((cents, place) => assert.deepEqual(run(cents), results[place], name + ' with ' + cents))
}
const tests = spawnSync('node', ['--test'], { encoding: 'utf8' })
assert.equal(tests.status, 0, 'the tests of the project fail')`,
}
