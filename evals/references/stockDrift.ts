import { stockDrift } from '../hard/stockDrift'
import type { Reference } from './types'

const { files } = stockDrift

export const stockDriftReference: Reference = {
  files: {
    'src/catalog.js': files['src/catalog.js'].replace(
      /\nexport function skusOf[\s\S]*$/,
      '',
    ),
    'src/stock.js': files['src/stock.js'].replace(
      /export function reserve[\s\S]*?\n}\n/,
      `function totalBySku(parts) {
  const totals = new Map()
  for (const { sku, quantity } of parts) totals.set(sku, (totals.get(sku) ?? 0) + quantity)
  return totals
}

export function reserve(parts) {
  const totals = totalBySku(parts)
  for (const [sku, quantity] of totals) if (level(sku).available < quantity) throw new Error('Not enough stock: ' + sku)
  for (const [sku, quantity] of totals) rowFor(sku).reserved += quantity
}
`,
    ),
    'src/cart.js': `import { partsOf } from './catalog.js'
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
  reserve(partsOf(product, quantity))
  cart.lines.set(product, (cart.lines.get(product) ?? 0) + quantity)
  cart.changedAt = now()
  publish('cart.changed', { cartId, product })
}

export function setQuantity(cartId, product, quantity) {
  const cart = getOpenCart(cartId)
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Bad quantity')
  const before = cart.lines.get(product)
  if (before === undefined) throw new Error('Not in cart: ' + product)
  if (quantity > before) reserve(partsOf(product, quantity - before))
  else release(partsOf(product, before - quantity))
  if (quantity > 0) cart.lines.set(product, quantity)
  else cart.lines.delete(product)
  cart.changedAt = now()
  publish('cart.changed', { cartId, product })
}

export function removeItem(cartId, product) {
  setQuantity(cartId, product, 0)
}

export function cartLines(cartId) {
  return Object.fromEntries(getOpenCart(cartId).lines)
}
`,
    'src/expiry.js': files['src/expiry.js'].replace(
      "cart.status === 'expired' || now() - cart.createdAt <= LIFETIME_MS",
      "cart.status !== 'open' || now() - cart.changedAt < LIFETIME_MS",
    ),
    'src/checkout.js': `import { getOpenCart } from './cartStore.js'
import { partsOf } from './catalog.js'
import { publish } from './events.js'
import { createOrder, discardOrder } from './orderStore.js'
import { ship } from './stock.js'

export function checkout(cartId, pay) {
  const cart = getOpenCart(cartId)
  if (cart.lines.size === 0) throw new Error('Cart is empty')
  const order = createOrder(Object.fromEntries(cart.lines))
  let paid = false
  try {
    paid = pay(order.id)
  } finally {
    if (!paid) discardOrder(order.id)
  }
  if (!paid) throw new Error('Payment declined')
  ship([...cart.lines].flatMap(([product, quantity]) => partsOf(product, quantity)))
  cart.status = 'ordered'
  publish('order.placed', { orderId: order.id })
  return order.id
}
`,
    'src/orderStore.js': `${files['src/orderStore.js']}
export function discardOrder(id) {
  orders.delete(id)
}
`,
    'src/returns.js': `import { partsOf } from './catalog.js'
import { publish } from './events.js'
import { getOrder } from './orderStore.js'
import { receive } from './stock.js'

export function returnGoods(orderId, items) {
  const order = getOrder(orderId)
  const returned = { ...order.returned }
  for (const { product, quantity } of items) {
    returned[product] = (returned[product] ?? 0) + quantity
    if (returned[product] > (order.lines[product] ?? 0)) throw new Error('Too many returned: ' + product)
  }
  order.returned = returned
  for (const { product, quantity, damaged } of items) {
    if (!damaged) for (const part of partsOf(product, quantity)) receive(part.sku, part.quantity)
  }
  publish('order.returned', { orderId })
}
`,
  },
  wrong: [
    {
      name: 'checks each part alone, so a bundle that lists a cup twice can reserve too many',
      edits: [
        {
          file: 'src/stock.js',
          find: 'const totals = totalBySku(parts)',
          put: 'const totals = parts.map(part => [part.sku, part.quantity])',
        },
      ],
    },
    {
      name: 'leaves the order behind when the payment is declined',
      edits: [
        {
          file: 'src/checkout.js',
          find: 'if (!paid) discardOrder(order.id)',
          put: '',
        },
      ],
    },
  ],
}
