import { describe, expect, it } from 'vitest';
import { buildCart, cartSignature, FREE_SHIPPING_THRESHOLD, PRODUCTS } from './cart';

const headphones = PRODUCTS.find((product) => product.id === 'p-headphones')!;
const mug = PRODUCTS.find((product) => product.id === 'p-mug')!;

describe('buildCart', () => {
  it('ignores zero and negative quantities', () => {
    const cart = buildCart({ 'p-headphones': 0, 'p-mug': -2 });
    expect(cart.lines).toHaveLength(0);
    expect(cart.subtotal).toBe(0);
    expect(cart.itemCount).toBe(0);
  });

  it('totals lines and adds shipping below the threshold', () => {
    const cart = buildCart({ 'p-mug': 2 });
    expect(cart.subtotal).toBe(mug.price * 2);
    expect(cart.shippingFee).toBe(4900);
    expect(cart.cart.currency).toBe('INR');
    expect(cart.items[0]).toMatchObject({
      productId: 'p-mug',
      categoryId: 'home',
      quantity: 2,
      unitPrice: mug.price,
    });
  });

  it('ships free at or above the threshold', () => {
    const below = buildCart({ 'p-mug': Math.floor((FREE_SHIPPING_THRESHOLD - 1) / mug.price) });
    expect(below.subtotal).toBeLessThan(FREE_SHIPPING_THRESHOLD);
    expect(below.shippingFee).toBe(4900);

    const cart = buildCart({ 'p-headphones': 1 });
    expect(cart.subtotal).toBeGreaterThanOrEqual(FREE_SHIPPING_THRESHOLD);
    expect(cart.shippingFee).toBe(0);
    expect(headphones.price).toBeGreaterThan(0);
  });

  it('creates a stable signature independent of product order', () => {
    const first = buildCart({ 'p-headphones': 1, 'p-mug': 1 });
    const second = buildCart({ 'p-mug': 1, 'p-headphones': 1 });
    expect(cartSignature(first.cart)).toBe(cartSignature(second.cart));
    expect(cartSignature(first.cart)).toContain('p-headphonesx1');
  });
});
