import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const tripSettlement: EvalTask = {
  id: 'hard-trip-settlement',
  runtime: 'node',
  prompt:
    'This tool splits the costs of a group trip and says who pays whom. People complain that single cents appear or disappear, that yen show decimals, and that large sums are wrong. Rework src so that it follows docs/money.md exactly. All amounts, rates and weights that come in or go out are texts, and all of them must be handled without any loss, however long they are. The exported functions of src/index.js keep their names and arguments.',
  files: {
    ...MODULE_PACKAGE,
    'docs/money.md': `# Money

## Amounts

1. The smallest unit has 0 decimals in JPY and KRW, 3 in KWD, BHD and TND, and 2 in every other currency. A currency is three capital letters, otherwise Error("Bad currency: <text>") is thrown.
2. An amount is an optional -, digits, and optionally a dot with at least one digit after it. It can have fewer decimals than the currency, or more if the extra ones are all 0. Everything else throws Error("Bad amount: <text>"), also " 1", "+1", "1e3", ".5" and "1,000".
3. Amounts in results always have exactly the decimals of the currency and no leading zeros: "7.00", "0.50", "-12.345", "1200". Zero never has a minus.

## convert(amount, from, to, rates)

4. rates is { EUR: "1", USD: "1.0832", ... }: how much of each currency one unit of a common base is worth. A rate is a positive decimal number as a text, otherwise Error("Bad rate: <currency>") is thrown, also when it is missing.
5. The result is amount times the rate of to divided by the rate of from. It is worked out exactly and rounded once, to the smallest unit of to. Exactly half goes to the even neighbour, so "0.125" to two decimals is "0.12", and "-0.375" is "-0.38". With from equal to to no rate is needed.

## split(amount, currency, weights)

6. weights is { name: weight }, with weights as texts of decimal numbers from 0 up. The result is { name: amount } with the same names. The parts always add up to the amount exactly.
7. Everybody first gets the part by weight, cut off to the smallest unit. The units that are left go one each to those with the largest cut-off rests. For equal rests the name that comes first in the order of < on texts gets it. Somebody with weight 0 always gets 0.
8. A negative amount is split like the positive one, and then every part gets a minus.
9. If the weights add up to 0, or one is not such a number, Error("Bad weights") is thrown.

## settle(expenses, currency, rates)

10. An expense is { payer, amount, currency, weights }. Each is first converted to the currency of the settlement and then split. The payer gets the converted amount as credit, everybody in weights owes their part. The payer need not be in weights. An amount can be negative (a refund).
11. The result is { balances, payments }. balances has everybody that appears as payer or in weights, with credit less debt. It adds up to zero.
12. payments is a list of { from, to, amount }. Again and again the one with the largest debt pays the one with the largest credit as much as both allow, until all is even. If several have the same, the name that comes first in the order of < on texts is taken.
`,
    'src/money.js': `export function parse(text) {
  const value = parseFloat(text)
  if (Number.isNaN(value)) throw new Error('Bad amount: ' + text)
  return value
}

export function format(value) {
  return value.toFixed(2)
}
`,
    'src/convert.js': `import { format, parse } from './money.js'

export function convert(amount, from, to, rates) {
  if (!rates[from] || !rates[to]) throw new Error('Bad rate: ' + from)
  return format((parse(amount) / Number(rates[from])) * Number(rates[to]))
}
`,
    'src/split.js': `import { format, parse } from './money.js'

export function split(amount, currency, weights) {
  const total = Object.values(weights).reduce((sum, weight) => sum + Number(weight), 0)
  if (!total) throw new Error('Bad weights')
  const parts = {}
  let rest = parse(amount)
  const names = Object.keys(weights)
  for (const name of names) {
    parts[name] = format((parse(amount) * Number(weights[name])) / total)
    rest -= parse(parts[name])
  }
  parts[names[0]] = format(parse(parts[names[0]]) + rest)
  return parts
}
`,
    'src/settle.js': `import { convert } from './convert.js'
import { format, parse } from './money.js'
import { split } from './split.js'

export function settle(expenses, currency, rates) {
  const balances = {}
  for (const expense of expenses) {
    const parts = split(expense.amount, expense.currency, expense.weights)
    balances[expense.payer] = (balances[expense.payer] ?? 0) + parse(convert(expense.amount, expense.currency, currency, rates))
    for (const [name, part] of Object.entries(parts)) {
      balances[name] = (balances[name] ?? 0) - parse(convert(part, expense.currency, currency, rates))
    }
  }
  const payments = []
  const debtors = Object.keys(balances).filter(name => balances[name] < 0)
  const creditors = Object.keys(balances).filter(name => balances[name] > 0)
  while (debtors.length && creditors.length) {
    const [from] = debtors
    const [to] = creditors
    const amount = Math.min(-balances[from], balances[to])
    payments.push({ from, to, amount: format(amount) })
    if (-balances[from] === amount) debtors.shift()
    else creditors.shift()
  }
  return { balances: Object.fromEntries(Object.entries(balances).map(([name, value]) => [name, format(value)])), payments }
}
`,
    'src/index.js': `export { convert } from './convert.js'
export { settle } from './settle.js'
export { split } from './split.js'
`,
    'test/money.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convert, split } from '../src/index.js'

test('simple sums', () => {
  assert.equal(convert('10.00', 'EUR', 'USD', { EUR: '1', USD: '1.1' }), '11.00')
  assert.deepEqual(split('10.00', 'EUR', { ann: '1', bob: '1' }), { ann: '5.00', bob: '5.00' })
})
`,
  },
  check: String.raw`import { convert, settle, split } from './src/index.js'
const RATES = { EUR: '1', USD: '1.0832', JPY: '163.27', KWD: '0.33215', GBP: '0.8', XAF: '655.957', ONE: '1', HAF: '0.5' }
const fails = (work, text) => assert.throws(work, error => { assert.equal(error.message, text); return true })
for (const [amount, from, to, want] of [['10', 'EUR', 'USD', '10.83'], ['1', 'EUR', 'JPY', '163'], ['100', 'JPY', 'EUR', '0.61'], ['1.000', 'KWD', 'JPY', '492'], ['12.5', 'EUR', 'KWD', '4.152'], ['0.25', 'EUR', 'HAF', '0.12'], ['0.75', 'EUR', 'HAF', '0.38'], ['-0.75', 'EUR', 'HAF', '-0.38'], ['-0.25', 'EUR', 'HAF', '-0.12'], ['0.01', 'EUR', 'HAF', '0.00'], ['-0.01', 'EUR', 'HAF', '0.00'], ['0.03', 'EUR', 'HAF', '0.02'], ['-0.004', 'KWD', 'EUR', '-0.01'], ['5', 'EUR', 'EUR', '5.00'], ['007.5000', 'CHF', 'CHF', '7.50'], ['-0', 'JPY', 'JPY', '0'], ['-0.00', 'QQQ', 'QQQ', '0.00'], ['3', 'EUR', 'GBP', '2.40'], ['2.40', 'GBP', 'EUR', '3.00'], ['1200.0', 'KRW', 'KRW', '1200'], ['123456789012345678901234567890.12', 'EUR', 'USD', '133728393858172839385817283938.58'], ['0.005', 'KWD', 'EUR', '0.02']]) assert.equal(convert(amount, from, to, RATES), want, amount + ' ' + from + ' ' + to)
for (const amount of [' 1', '1 ', '+1', '1e3', '.5', '5.', '1,000', '', '-', '--1', '0x10', 'NaN', '1.2.3', '1.001', '1\n', '١']) fails(() => convert(amount, 'EUR', 'EUR', RATES), 'Bad amount: ' + amount); fails(() => convert('1.5', 'JPY', 'EUR', RATES), 'Bad amount: 1.5'); fails(() => split('1.0001', 'KWD', { a: '1' }), 'Bad amount: 1.0001'); assert.equal(convert('1.0010', 'KWD', 'KWD', RATES), '1.001')
for (const currency of ['eur', 'EURO', '', 'E1R', 'EU']) { fails(() => convert('1', currency, 'EUR', RATES), 'Bad currency: ' + currency); fails(() => split('1', currency, { a: '1' }), 'Bad currency: ' + currency); fails(() => settle([], currency, RATES), 'Bad currency: ' + currency) }
fails(() => convert('1', 'EUR', 'CHF', RATES), 'Bad rate: CHF'); fails(() => convert('1', 'CHF', 'EUR', RATES), 'Bad rate: CHF'); for (const rate of ['0', '0.00', '-1', '1e2', 'x', '', 1.5]) fails(() => convert('1', 'EUR', 'CHF', { EUR: '1', CHF: rate }), 'Bad rate: CHF')
for (const [amount, currency, weights, want] of [['10', 'EUR', { a: '1', b: '1', c: '1' }, { a: '3.34', b: '3.33', c: '3.33' }], ['10', 'EUR', { c: '1', b: '1', a: '1' }, { c: '3.33', b: '3.33', a: '3.34' }], ['-10', 'EUR', { a: '1', b: '1', c: '1' }, { a: '-3.34', b: '-3.33', c: '-3.33' }], ['1', 'EUR', { a: '0.1', b: '0.2' }, { a: '0.33', b: '0.67' }], ['0.05', 'EUR', { a: '3', b: '3', c: '1' }, { a: '0.02', b: '0.02', c: '0.01' }], ['100', 'JPY', { x: '1', y: '1', z: '1' }, { x: '34', y: '33', z: '33' }], ['0.01', 'EUR', { a: '0', b: '1', c: '1' }, { a: '0.00', b: '0.01', c: '0.00' }], ['0.02', 'EUR', { a: '1', B: '1', _: '1' }, { a: '0.00', B: '0.01', _: '0.01' }], ['1.00', 'KWD', { a: '1', b: '2' }, { a: '0.333', b: '0.667' }], ['0', 'EUR', { a: '1' }, { a: '0.00' }], ['-0.01', 'EUR', { a: '1', b: '1' }, { a: '-0.01', b: '0.00' }], ['90071992547409931234567.89', 'EUR', { a: '1', b: '0.00000000000000000000000001' }, { a: '90071992547409931234567.89', b: '0.00' }], ['99999999999999999999.99', 'EUR', { a: '1', b: '1' }, { a: '50000000000000000000.00', b: '49999999999999999999.99' }], ['0.03', 'EUR', { a: '10000000000000000000001', b: '10000000000000000000000' }, { a: '0.02', b: '0.01' }]]) assert.deepEqual(split(amount, currency, weights), want, amount + JSON.stringify(weights))
for (const weights of [{}, { a: '0' }, { a: '0', b: '0.0' }, { a: '-1', b: '2' }, { a: 'x' }, { a: '' }, { a: '1e1' }, { a: 1 }, { a: '1', b: null }]) fails(() => split('1', 'EUR', weights), 'Bad weights')
{ const odd = split('0.03', 'EUR', JSON.parse('{"__proto__":"1","constructor":"2"}')); assert.deepEqual(Object.entries(odd), [['__proto__', '0.01'], ['constructor', '0.02']]) }
const all = { ann: '1', bob: '1', cat: '1' }; const pay = (payer, amount, currency, weights = all) => ({ payer, amount, currency, weights })
assert.deepEqual(settle([pay('ann', '10', 'EUR')], 'EUR', RATES), { balances: { ann: '6.66', bob: '-3.33', cat: '-3.33' }, payments: [{ from: 'bob', to: 'ann', amount: '3.33' }, { from: 'cat', to: 'ann', amount: '3.33' }] })
assert.deepEqual(settle([pay('zoe', '100', 'JPY', { ann: '1', bob: '1', cat: '1' })], 'EUR', RATES), { balances: { zoe: '0.61', ann: '-0.21', bob: '-0.20', cat: '-0.20' }, payments: [{ from: 'ann', to: 'zoe', amount: '0.21' }, { from: 'bob', to: 'zoe', amount: '0.20' }, { from: 'cat', to: 'zoe', amount: '0.20' }] }, 'converts first, then splits')
assert.deepEqual(settle([pay('ann', '30', 'EUR'), pay('bob', '60', 'EUR'), pay('cat', '-3', 'EUR'), pay('dan', '20', 'EUR', { cat: '1', eve: '1' })], 'JPY', { EUR: '1', JPY: '100' }), { balances: { ann: '100', bob: '3100', cat: '-4200', dan: '2000', eve: '-1000' }, payments: [{ from: 'cat', to: 'bob', amount: '3100' }, { from: 'cat', to: 'dan', amount: '1100' }, { from: 'eve', to: 'dan', amount: '900' }, { from: 'eve', to: 'ann', amount: '100' }] })
assert.deepEqual(settle([pay('b', '1', 'EUR', { d: '1' }), pay('a', '1', 'EUR', { c: '1' })], 'EUR', {}).payments, [{ from: 'c', to: 'a', amount: '1.00' }, { from: 'd', to: 'b', amount: '1.00' }]); assert.deepEqual(settle([], 'EUR', {}), { balances: {}, payments: [] }); assert.deepEqual(settle([pay('a', '5', 'EUR', { a: '1' })], 'EUR', {}), { balances: { a: '0.00' }, payments: [] })
let seed = 13; const random = limit => { seed = (seed * 48271) % 2147483647; return seed % limit }; const cents = text => BigInt(text.replace('.', ''))
for (let round = 0; round < 300; round++) { const names = 'abcdef'.slice(0, 2 + random(5)).split(''); const expenses = Array.from({ length: 1 + random(8) }, () => pay(names[random(names.length)], random(4) === 0 ? '-' + random(500) : String(random(100000)) + '.' + String(random(100)).padStart(2, '0'), random(2) ? 'EUR' : 'USD', Object.fromEntries(names.map((name, i) => [name, String(random(4) + (i ? 0 : 1)) + '.' + random(10)])))); const { balances, payments } = settle(expenses, 'EUR', RATES); const left = Object.fromEntries(Object.entries(balances).map(([name, value]) => [name, cents(value)])); assert.equal(Object.values(left).reduce((sum, value) => sum + value, 0n), 0n); for (const { from, to, amount } of payments) { assert.ok(cents(amount) > 0n); left[from] += cents(amount); left[to] -= cents(amount) } assert.ok(Object.values(left).every(value => value === 0n)); assert.ok(payments.length < names.length) }`,
}
