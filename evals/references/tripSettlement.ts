import type { Reference } from './types'

export const tripSettlementReference: Reference = {
  files: {
    'src/decimal.js': String.raw`const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/

export function parseDecimal(text) {
  const match = typeof text === 'string' ? DECIMAL.exec(text) : null
  if (!match) return null
  const [, sign, whole, decimals = ''] = match
  const digits = BigInt(whole + decimals)
  return { digits: sign ? -digits : digits, scale: decimals.length }
}

export function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

export const powerOfTen = exponent => 10n ** BigInt(exponent)
export const absolute = value => (value < 0n ? -value : value)
`,
    'src/money.js': `import { absolute, parseDecimal, powerOfTen } from './decimal.js'

const DECIMALS = new Map([
  ['JPY', 0],
  ['KRW', 0],
  ['KWD', 3],
  ['BHD', 3],
  ['TND', 3],
])
const USUAL_DECIMALS = 2

export function decimalsOf(currency) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw new Error('Bad currency: ' + currency)
  }
  return DECIMALS.get(currency) ?? USUAL_DECIMALS
}

export function parse(text, currency) {
  const decimals = decimalsOf(currency)
  const number = parseDecimal(text)
  if (!number) throw new Error('Bad amount: ' + text)
  if (number.scale <= decimals) return number.digits * powerOfTen(decimals - number.scale)
  const extra = powerOfTen(number.scale - decimals)
  if (number.digits % extra !== 0n) throw new Error('Bad amount: ' + text)
  return number.digits / extra
}

export function format(units, currency) {
  const decimals = decimalsOf(currency)
  const digits = absolute(units).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const text = decimals ? whole + '.' + digits.slice(-decimals) : whole
  return units < 0n ? '-' + text : text
}
`,
    'src/convert.js': `import { absolute, parseDecimal, powerOfTen } from './decimal.js'
import { decimalsOf, format, parse } from './money.js'

function rateOf(currency, rates) {
  const rate = Object.hasOwn(rates, currency) ? parseDecimal(rates[currency]) : null
  if (!rate || rate.digits <= 0n) throw new Error('Bad rate: ' + currency)
  return rate
}

function divideHalfEven(dividend, divisor) {
  const size = absolute(dividend)
  let quotient = size / divisor
  const twice = (size % divisor) * 2n
  if (twice > divisor || (twice === divisor && quotient % 2n === 1n)) quotient++
  return dividend < 0n ? -quotient : quotient
}

export function convertUnits(units, from, to, rates) {
  if (from === to) return units
  const fromRate = rateOf(from, rates)
  const toRate = rateOf(to, rates)
  const dividend = units * toRate.digits * powerOfTen(fromRate.scale + decimalsOf(to))
  const divisor = fromRate.digits * powerOfTen(toRate.scale + decimalsOf(from))
  return divideHalfEven(dividend, divisor)
}

export function convert(amount, from, to, rates) {
  const units = parse(amount, from)
  decimalsOf(to)
  return format(convertUnits(units, from, to, rates), to)
}
`,
    'src/split.js': `import { absolute, compareNames, parseDecimal, powerOfTen } from './decimal.js'
import { format, parse } from './money.js'

function parseWeights(weights) {
  const entries = Object.entries(weights).map(([name, text]) => ({ name, number: parseDecimal(text) }))
  if (entries.some(({ number }) => !number || number.digits < 0n)) throw new Error('Bad weights')
  const scale = Math.max(0, ...entries.map(({ number }) => number.scale))
  const scaled = entries.map(({ name, number }) => ({ name, weight: number.digits * powerOfTen(scale - number.scale) }))
  const total = scaled.reduce((sum, { weight }) => sum + weight, 0n)
  if (total === 0n) throw new Error('Bad weights')
  return { scaled, total }
}

export function splitUnits(units, weights) {
  const { scaled, total } = parseWeights(weights)
  const size = absolute(units)
  const parts = scaled.map(({ name, weight }) => ({ name, units: (size * weight) / total, rest: (size * weight) % total }))
  const left = Number(size - parts.reduce((sum, part) => sum + part.units, 0n))
  const byRest = [...parts].sort((a, b) => (a.rest === b.rest ? compareNames(a.name, b.name) : a.rest > b.rest ? -1 : 1))
  for (const part of byRest.slice(0, left)) part.units++
  return parts.map(part => [part.name, units < 0n ? -part.units : part.units])
}

export function split(amount, currency, weights) {
  const parts = splitUnits(parse(amount, currency), weights)
  return Object.fromEntries(parts.map(([name, units]) => [name, format(units, currency)]))
}
`,
    'src/settle.js': `import { convertUnits } from './convert.js'
import { compareNames } from './decimal.js'
import { decimalsOf, format, parse } from './money.js'
import { splitUnits } from './split.js'

function balancesOf(expenses, currency, rates) {
  const balances = new Map()
  const add = (name, units) => balances.set(name, (balances.get(name) ?? 0n) + units)
  for (const expense of expenses) {
    const units = convertUnits(parse(expense.amount, expense.currency), expense.currency, currency, rates)
    add(expense.payer, units)
    for (const [name, part] of splitUnits(units, expense.weights)) add(name, -part)
  }
  return balances
}

function largest(balances, sign) {
  const candidates = [...balances].map(([name, units]) => ({ name, units: units * sign })).filter(({ units }) => units > 0n)
  candidates.sort((a, b) => (a.units === b.units ? compareNames(a.name, b.name) : a.units > b.units ? -1 : 1))
  return candidates[0]
}

function paymentsFor(balances) {
  const open = new Map(balances)
  const payments = []
  for (;;) {
    const debtor = largest(open, -1n)
    const creditor = largest(open, 1n)
    if (!debtor || !creditor) return payments
    const units = debtor.units < creditor.units ? debtor.units : creditor.units
    open.set(debtor.name, units - debtor.units)
    open.set(creditor.name, creditor.units - units)
    payments.push({ from: debtor.name, to: creditor.name, units })
  }
}

export function settle(expenses, currency, rates) {
  decimalsOf(currency)
  const balances = balancesOf(expenses, currency, rates)
  return {
    balances: Object.fromEntries([...balances].map(([name, units]) => [name, format(units, currency)])),
    payments: paymentsFor(balances).map(({ from, to, units }) => ({ from, to, amount: format(units, currency) })),
  }
}
`,
  },
  wrong: [
    {
      name: 'rounds exact halves away from zero',
      edits: [
        {
          file: 'src/convert.js',
          find: 'twice > divisor || (twice === divisor && quotient % 2n === 1n)',
          put: 'twice >= divisor',
        },
      ],
    },
    {
      name: 'gives the units that are left to the first names and not to the largest rests',
      edits: [
        {
          file: 'src/split.js',
          find: 'a.rest === b.rest ? compareNames(a.name, b.name) : a.rest > b.rest ? -1 : 1',
          put: 'compareNames(a.name, b.name)',
        },
      ],
    },
  ],
}
