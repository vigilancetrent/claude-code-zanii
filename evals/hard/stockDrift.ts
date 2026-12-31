import type { EvalTask } from '../tasks'
import { MODULE_PACKAGE } from './project'

export const stockDrift: EvalTask = {
  id: 'hard-stock-drift',
  runtime: 'node',
  prompt:
    'The warehouse says the stock numbers of this shop drift: after a busy day some goods are reserved that no cart holds, some reservations are negative, and some goods are counted twice after a return. The rules are in docs/stock.md. Find every place in src that breaks a rule and fix it. Exported names, signatures and error messages stay as they are. The tests in test/ pass today and must still pass.',
  files: {
    ...MODULE_PACKAGE,
    'docs/stock.md': `# Stock rules

Every article has two counters. onHand is what lies in the warehouse. reserved is what open carts hold. available is onHand less reserved and is never below zero.

1. A cart line for a bundle holds the parts of the bundle, each as often as the bundle lists it. A bundle may list the same article in more than one row, and the rows then add up.
2. At any time reserved is exactly what all open carts hold together.
3. An operation that throws changes nothing: no counter, no cart, no order, no event.
4. A cart expires when nothing has been changed in it for 30 minutes. At exactly 30 minutes it is expired. Every successful addItem or setQuantity counts as a change. Expired carts give back what they hold. Only open carts can expire.
5. setQuantity with 0 removes the line. A line that is not in the cart throws "Not in cart: <product>".
6. Checkout asks for the payment first. When the payment is declined the cart stays open and keeps its goods. When it is accepted the goods leave the warehouse, so onHand and reserved both go down.
7. Goods can come back in several returns. Over all returns of an order no product can come back more often than it was sold, otherwise "Too many returned: <product>" is thrown. Only undamaged goods go back to onHand, but damaged goods also count as returned.
8. Events are published after the change is complete, once for each successful operation.
`,
    'src/clock.js': `let read = () => Date.now()

export function now() {
  return read()
}

export function useClock(next) {
  read = next
}
`,
    'src/catalog.js': `const bundles = new Map([
  ['breakfast', [{ sku: 'coffee', quantity: 1 }, { sku: 'cup', quantity: 2 }]],
  ['party', [{ sku: 'cup', quantity: 6 }, { sku: 'plate', quantity: 6 }, { sku: 'cup', quantity: 2 }]],
])

export function partsOf(product, quantity) {
  const parts = bundles.get(product)
  if (!parts) return [{ sku: product, quantity }]
  return parts.map(part => ({ sku: part.sku, quantity: part.quantity * quantity }))
}

export function skusOf(product) {
  return bundles.get(product)?.map(part => part.sku) ?? [product]
}
`,
    'src/events.js': `const listeners = new Set()

export function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function publish(name, detail) {
  for (const listener of listeners) listener({ name, detail })
}
`,
    'src/stock.js': `const rows = new Map()

function rowFor(sku) {
  if (!rows.has(sku)) rows.set(sku, { onHand: 0, reserved: 0 })
  return rows.get(sku)
}

export function receive(sku, quantity) {
  rowFor(sku).onHand += quantity
}

export function level(sku) {
  const { onHand, reserved } = rowFor(sku)
  return { onHand, reserved, available: onHand - reserved }
}

export function reserve(parts) {
  for (const { sku, quantity } of parts) {
    const row = rowFor(sku)
    if (row.onHand - row.reserved < quantity) throw new Error('Not enough stock: ' + sku)
    row.reserved += quantity
  }
}

export function release(parts) {
  for (const { sku, quantity } of parts) rowFor(sku).reserved -= quantity
}

export function ship(parts) {
  for (const { sku, quantity } of parts) {
    const row = rowFor(sku)
    row.onHand -= quantity
    row.reserved -= quantity
  }
}
`,
    'src/cartStore.js': `const carts = new Map()
let lastId = 0

export function createCart(time) {
  const cart = { id: 'c' + ++lastId, status: 'open', createdAt: time, changedAt: time, lines: new Map() }
  carts.set(cart.id, cart)
  return cart
}

export function getOpenCart(id) {
  const cart = carts.get(id)
  if (!cart || cart.status !== 'open') throw new Error('No open cart: ' + id)
  return cart
}

export function allCarts() {
  return [...carts.values()]
}
`,
    'src/cart.js': `import { partsOf, skusOf } from './catalog.js'
import { createCart, getOpenCart } from './cartStore.js'
import { now } from './clock.js'
import { publish } from './events.js'
import { release, reserve } from './stock.js'

export function openCart() {
  return createCart(now()).id
}

export function addItem(cartId, product, quantity) {
  const cart = getOpenCart(cartId)
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Bad quantity')
  cart.lines.set(product, (cart.lines.get(product) ?? 0) + quantity)
  reserve(partsOf(product, quantity))
  cart.changedAt = now()
  publish('cart.changed', { cartId, product })
}

export function setQuantity(cartId, product, quantity) {
  const cart = getOpenCart(cartId)
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Bad quantity')
  const before = cart.lines.get(product)
  if (before === undefined) throw new Error('Not in cart: ' + product)
  release(partsOf(product, before))
  if (quantity > 0) reserve(partsOf(product, quantity))
  if (quantity > 0) cart.lines.set(product, quantity)
  else cart.lines.delete(product)
  publish('cart.changed', { cartId, product })
}

export function removeItem(cartId, product) {
  const cart = getOpenCart(cartId)
  const quantity = cart.lines.get(product)
  if (quantity === undefined) throw new Error('Not in cart: ' + product)
  release(skusOf(product).map(sku => ({ sku, quantity })))
  cart.lines.delete(product)
  cart.changedAt = now()
  publish('cart.changed', { cartId, product })
}

export function cartLines(cartId) {
  return Object.fromEntries(getOpenCart(cartId).lines)
}
`,
    'src/expiry.js': `import { allCarts } from './cartStore.js'
import { partsOf } from './catalog.js'
import { now } from './clock.js'
import { publish } from './events.js'
import { release } from './stock.js'

const LIFETIME_MS = 30 * 60_000

export function expireCarts() {
  const expired = []
  for (const cart of allCarts()) {
    if (cart.status === 'expired' || now() - cart.createdAt <= LIFETIME_MS) continue
    for (const [product, quantity] of cart.lines) release(partsOf(product, quantity))
    cart.status = 'expired'
    expired.push(cart.id)
    publish('cart.expired', { cartId: cart.id })
  }
  return expired
}
`,
    'src/orderStore.js': `const orders = new Map()
let lastId = 0

export function createOrder(lines) {
  const order = { id: 'o' + ++lastId, lines: { ...lines }, returned: {} }
  orders.set(order.id, order)
  return order
}

export function getOrder(id) {
  const order = orders.get(id)
  if (!order) throw new Error('No order: ' + id)
  return order
}

export function orderCount() {
  return orders.size
}
`,
    'src/checkout.js': `import { getOpenCart } from './cartStore.js'
import { partsOf } from './catalog.js'
import { publish } from './events.js'
import { createOrder } from './orderStore.js'
import { receive, ship } from './stock.js'

export function checkout(cartId, pay) {
  const cart = getOpenCart(cartId)
  if (cart.lines.size === 0) throw new Error('Cart is empty')
  const parts = [...cart.lines].flatMap(([product, quantity]) => partsOf(product, quantity))
  const order = createOrder(Object.fromEntries(cart.lines))
  ship(parts)
  if (!pay(order.id)) {
    for (const { sku, quantity } of parts) receive(sku, quantity)
    throw new Error('Payment declined')
  }
  cart.status = 'ordered'
  publish('order.placed', { orderId: order.id })
  return order.id
}
`,
    'src/returns.js': `import { partsOf } from './catalog.js'
import { publish } from './events.js'
import { getOrder } from './orderStore.js'
import { receive } from './stock.js'

export function returnGoods(orderId, items) {
  const order = getOrder(orderId)
  for (const { product, quantity, damaged } of items) {
    if (quantity > (order.lines[product] ?? 0)) throw new Error('Too many returned: ' + product)
    order.returned[product] = quantity
    if (!damaged) for (const part of partsOf(product, quantity)) receive(part.sku, part.quantity)
  }
  publish('order.returned', { orderId })
}
`,
    'src/index.js': `export { addItem, cartLines, openCart, removeItem, setQuantity } from './cart.js'
export { checkout } from './checkout.js'
export { useClock } from './clock.js'
export { subscribe } from './events.js'
export { expireCarts } from './expiry.js'
export { orderCount } from './orderStore.js'
export { returnGoods } from './returns.js'
export { level, receive } from './stock.js'
`,
    'test/shop.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addItem, checkout, level, openCart, receive, removeItem, returnGoods } from '../src/index.js'

test('buy and return one article', () => {
  receive('lamp', 5)
  const cart = openCart()
  addItem(cart, 'lamp', 2)
  assert.deepEqual(level('lamp'), { onHand: 5, reserved: 2, available: 3 })
  const order = checkout(cart, () => true)
  assert.deepEqual(level('lamp'), { onHand: 3, reserved: 0, available: 3 })
  returnGoods(order, [{ product: 'lamp', quantity: 1 }])
  assert.equal(level('lamp').onHand, 4)
})

test('remove an article', () => {
  receive('chair', 1)
  const cart = openCart()
  addItem(cart, 'chair', 1)
  removeItem(cart, 'chair')
  assert.equal(level('chair').available, 1)
})
`,
  },
  check: `import * as shop from './src/index.js'
const { addItem, cartLines, checkout, expireCarts, level, openCart, orderCount, receive, removeItem, returnGoods, setQuantity, subscribe, useClock } = shop
let time = 0; useClock(() => time); const MINUTE = 60_000
const events = []; subscribe(event => events.push(event.name))
const held = sku => level(sku).reserved
receive('coffee', 10); receive('cup', 20); receive('plate', 20)
const a = openCart(); addItem(a, 'breakfast', 2); assert.equal(held('cup'), 4); removeItem(a, 'breakfast'); assert.deepEqual([held('cup'), held('coffee')], [0, 0], 'bundle release')
addItem(a, 'party', 1); assert.deepEqual([held('cup'), held('plate')], [8, 6])
let count = events.length
assert.throws(() => addItem(a, 'party', 2), /Not enough stock: cup/); assert.deepEqual([held('cup'), held('plate')], [8, 6], 'failed add keeps parts'); assert.deepEqual(cartLines(a), { party: 1 })
assert.throws(() => addItem(a, 'breakfast', 7), /Not enough stock: cup/); assert.deepEqual([held('coffee'), held('cup')], [0, 8]); assert.deepEqual(cartLines(a), { party: 1 }); 
assert.throws(() => setQuantity(a, 'party', 3), /Not enough stock/); assert.deepEqual([held('cup'), held('plate')], [8, 6], 'failed setQuantity'); assert.deepEqual(cartLines(a), { party: 1 }); assert.equal(events.length, count)
setQuantity(a, 'party', 2); assert.deepEqual([held('cup'), held('plate')], [16, 12]); setQuantity(a, 'party', 0); assert.deepEqual(cartLines(a), {}); assert.equal(held('cup'), 0)
assert.throws(() => setQuantity(a, 'party', 1), /Not in cart: party/)
receive('lamp', 10)
time = 100 * MINUTE; const b = openCart(); addItem(b, 'lamp', 1); time += 20 * MINUTE; setQuantity(b, 'lamp', 3); time += 29 * MINUTE; assert.ok(!expireCarts().includes(b), 'changed cart is alive'); assert.equal(held('lamp'), 3)
assert.throws(() => setQuantity(b, 'lamp', 99), /Not enough stock/); assert.throws(() => addItem(b, 'lamp', 99), /Not enough stock/)
time += MINUTE; assert.deepEqual(expireCarts(), [b], 'exactly 30 minutes'); assert.equal(held('lamp'), 0); assert.deepEqual(expireCarts(), [])
const c = openCart(); addItem(c, 'lamp', 4); addItem(c, 'breakfast', 1); const orders = orderCount(); count = events.length
assert.throws(() => checkout(c, () => false), /Payment declined/); assert.deepEqual(level('lamp'), { onHand: 10, reserved: 4, available: 6 }); assert.equal(orderCount(), orders); assert.equal(events.length, count)
assert.throws(() => checkout(c, () => { throw new Error('offline') }), /offline/); assert.deepEqual(level('lamp'), { onHand: 10, reserved: 4, available: 6 }); assert.equal(orderCount(), orders)
const order = checkout(c, () => true); assert.equal(orderCount(), orders + 1); assert.deepEqual(level('lamp'), { onHand: 6, reserved: 0, available: 6 }); assert.equal(level('cup').onHand, 18)
time += 500 * MINUTE; expireCarts(); assert.equal(held('lamp'), 0, 'ordered carts do not expire'); assert.throws(() => addItem(c, 'lamp', 1), /No open cart/)
returnGoods(order, [{ product: 'lamp', quantity: 2 }]); assert.equal(level('lamp').onHand, 8); returnGoods(order, [{ product: 'lamp', quantity: 1, damaged: true }]); assert.equal(level('lamp').onHand, 8)
count = events.length; assert.throws(() => returnGoods(order, [{ product: 'lamp', quantity: 2 }]), /Too many returned: lamp/)
assert.throws(() => returnGoods(order, [{ product: 'breakfast', quantity: 1 }, { product: 'lamp', quantity: 2 }]), /Too many returned: lamp/); assert.deepEqual([level('cup').onHand, level('lamp').onHand], [18, 8], 'failed return changes nothing'); assert.equal(events.length, count)
assert.throws(() => returnGoods(order, [{ product: 'lamp', quantity: 1 }, { product: 'lamp', quantity: 1 }]), /Too many returned: lamp/); assert.equal(level('lamp').onHand, 8)
returnGoods(order, [{ product: 'lamp', quantity: 1 }, { product: 'breakfast', quantity: 1 }]); assert.deepEqual([level('lamp').onHand, level('cup').onHand, level('coffee').onHand], [9, 20, 10]); assert.equal(events.length, count + 1)`,
}
