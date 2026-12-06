import type { CartItemPayload, CartPayload } from './types';
import { CURRENCY } from './format';

export interface Product {
  id: string;
  name: string;
  categoryId: 'electronics' | 'apparel' | 'home';
  categoryLabel: string;
  price: number;
  emoji: string;
  blurb: string;
}

/** Demo catalogue only — the voucher module never reads products. */
export const PRODUCTS: Product[] = [
  {
    id: 'p-headphones',
    name: 'Aurora Wireless Headphones',
    categoryId: 'electronics',
    categoryLabel: 'Electronics',
    price: 249900,
    emoji: '🎧',
    blurb: '40h battery, active noise cancelling.',
  },
  {
    id: 'p-keyboard',
    name: 'Nimbus Mechanical Keyboard',
    categoryId: 'electronics',
    categoryLabel: 'Electronics',
    price: 189900,
    emoji: '⌨️',
    blurb: 'Hot-swappable switches, compact layout.',
  },
  {
    id: 'p-speaker',
    name: 'Pebble Bluetooth Speaker',
    categoryId: 'electronics',
    categoryLabel: 'Electronics',
    price: 79900,
    emoji: '🔊',
    blurb: 'Pocket speaker with surprisingly big sound.',
  },
  {
    id: 'p-tee',
    name: 'Everyday Cotton Tee',
    categoryId: 'apparel',
    categoryLabel: 'Apparel',
    price: 49900,
    emoji: '👕',
    blurb: 'Heavyweight organic cotton, unisex fit.',
  },
  {
    id: 'p-jacket',
    name: 'Trailhead Rain Jacket',
    categoryId: 'apparel',
    categoryLabel: 'Apparel',
    price: 459900,
    emoji: '🧥',
    blurb: 'Packable shell for sudden weather.',
  },
  {
    id: 'p-lamp',
    name: 'Halo Desk Lamp',
    categoryId: 'home',
    categoryLabel: 'Home',
    price: 129900,
    emoji: '💡',
    blurb: 'Warm-to-cool dimming with USB-C.',
  },
  {
    id: 'p-mug',
    name: 'Slow Morning Mug',
    categoryId: 'home',
    categoryLabel: 'Home',
    price: 29900,
    emoji: '☕',
    blurb: 'Double-walled stoneware, 350 ml.',
  },
  {
    id: 'p-planter',
    name: 'Terra Self-Watering Planter',
    categoryId: 'home',
    categoryLabel: 'Home',
    price: 99900,
    emoji: '🪴',
    blurb: 'For people who travel a lot.',
  },
];

export const FREE_SHIPPING_THRESHOLD = 99900;
export const SHIPPING_FEE = 4900;

export interface CartLine {
  product: Product;
  quantity: number;
  lineTotal: number;
}

export interface BuiltCart {
  lines: CartLine[];
  items: CartItemPayload[];
  subtotal: number;
  shippingFee: number;
  itemCount: number;
  cart: CartPayload;
}

export function buildCart(quantities: Record<string, number>): BuiltCart {
  const lines: CartLine[] = [];

  for (const product of PRODUCTS) {
    const quantity = Math.max(0, Math.floor(quantities[product.id] ?? 0));
    if (quantity === 0) continue;
    lines.push({ product, quantity, lineTotal: product.price * quantity });
  }

  const subtotal = lines.reduce((total, line) => total + line.lineTotal, 0);
  const itemCount = lines.reduce((total, line) => total + line.quantity, 0);
  const shippingFee =
    subtotal === 0 || subtotal >= FREE_SHIPPING_THRESHOLD || itemCount === 0 ? 0 : SHIPPING_FEE;

  return {
    lines,
    itemCount,
    subtotal,
    shippingFee,
    items: lines.map((line) => ({
      productId: line.product.id,
      categoryId: line.product.categoryId,
      name: line.product.name,
      quantity: line.quantity,
      unitPrice: line.product.price,
    })),
    cart: {
      items: lines.map((line) => ({
        productId: line.product.id,
        categoryId: line.product.categoryId,
        name: line.product.name,
        quantity: line.quantity,
        unitPrice: line.product.price,
      })),
      subtotal,
      shippingFee,
      currency: CURRENCY,
    },
  };
}

export function cartSignature(cart: CartPayload): string {
  return cart.items
    .map((item) => `${item.productId}x${item.quantity}`)
    .sort()
    .join('|');
}
