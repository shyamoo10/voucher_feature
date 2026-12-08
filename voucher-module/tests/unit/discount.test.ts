import { describe, expect, it } from 'vitest';
import { computeDiscount, type DiscountVoucher } from '../../src/core/discount';
import type { Cart, VoucherEligibility } from '../../src/core/types';

const noRestrictions: VoucherEligibility = {
  productIds: [],
  categoryIds: [],
  excludedProductIds: [],
  firstOrderOnly: false,
  allowedUserIds: [],
};

function voucher(overrides: Partial<DiscountVoucher> = {}): DiscountVoucher {
  return {
    type: 'PERCENTAGE',
    value: 10,
    maxDiscountAmount: null,
    eligibility: noRestrictions,
    ...overrides,
  };
}

function cart(overrides: Partial<Cart> = {}): Cart {
  return {
    items: [{ productId: 'p1', categoryId: 'c1', quantity: 1, unitPrice: 1000 }],
    shippingFee: 0,
    ...overrides,
  };
}

describe('computeDiscount', () => {
  it('rounds percentage discounts down', () => {
    const result = computeDiscount(voucher({ value: 10 }), cart({
      items: [{ productId: 'p1', quantity: 1, unitPrice: 1999 }],
    }));
    expect(result.discountAmount).toBe(199);
    expect(result.finalTotal).toBe(1800);
  });

  it('applies the maximum discount cap after rounding', () => {
    const result = computeDiscount(voucher({ value: 50, maxDiscountAmount: 250 }), cart({
      items: [{ productId: 'p1', quantity: 1, unitPrice: 1000 }],
    }));
    expect(result.discountAmount).toBe(250);
    expect(result.finalTotal).toBe(750);
  });

  it('caps a 10% GBP code at 5000 pence on a 2000 pence cart', () => {
    const result = computeDiscount(
      voucher({ value: 10, maxDiscountAmount: 5000 }),
      cart({
        items: [{ productId: 'p1', quantity: 1, unitPrice: 2000 }],
        shippingFee: 0,
        currency: 'GBP',
      }),
    );
    // 10% of 2000 is 200, well below the cap.
    expect(result.discountAmount).toBe(200);
    expect(result.finalTotal).toBe(1800);
  });

  it('caps a 10% GBP code at 5000 pence on a 90000 pence cart', () => {
    const result = computeDiscount(
      voucher({ value: 10, maxDiscountAmount: 5000 }),
      cart({
        items: [{ productId: 'p1', quantity: 1, unitPrice: 90000 }],
        shippingFee: 0,
        currency: 'GBP',
      }),
    );
    // 10% of 90000 is 9000, so the 5000 pence cap applies.
    expect(result.discountAmount).toBe(5000);
    expect(result.finalTotal).toBe(85000);
  });

  it('ignores products excluded from the voucher', () => {
    const result = computeDiscount(
      voucher({ value: 100, eligibility: { ...noRestrictions, excludedProductIds: ['p2'] } }),
      cart({
        items: [
          { productId: 'p1', quantity: 1, unitPrice: 500 },
          { productId: 'p2', quantity: 1, unitPrice: 900 },
        ],
      }),
    );
    expect(result.eligibleSubtotal).toBe(500);
    expect(result.discountAmount).toBe(500);
    expect(result.finalTotal).toBe(900);
  });

  it('counts only products in the product restriction list', () => {
    const result = computeDiscount(
      voucher({ value: 10, eligibility: { ...noRestrictions, productIds: ['p2'] } }),
      cart({
        items: [
          { productId: 'p1', quantity: 1, unitPrice: 500 },
          { productId: 'p2', quantity: 2, unitPrice: 400 },
        ],
      }),
    );
    expect(result.eligibleSubtotal).toBe(800);
    expect(result.discountAmount).toBe(80);
    expect(result.finalTotal).toBe(1220);
  });

  it('counts only categories in the category restriction list', () => {
    const result = computeDiscount(
      voucher({ value: 20, eligibility: { ...noRestrictions, categoryIds: ['c2'] } }),
      cart({
        items: [
          { productId: 'p1', categoryId: 'c1', quantity: 1, unitPrice: 500 },
          { productId: 'p2', categoryId: 'c2', quantity: 3, unitPrice: 300 },
        ],
      }),
    );
    expect(result.eligibleSubtotal).toBe(900);
    expect(result.discountAmount).toBe(180);
  });

  it('never discounts a fixed amount above the eligible subtotal', () => {
    const result = computeDiscount(voucher({ type: 'FIXED_AMOUNT', value: 5000 }), cart({
      items: [{ productId: 'p1', quantity: 1, unitPrice: 1200 }],
    }));
    expect(result.discountAmount).toBe(1200);
    expect(result.finalTotal).toBe(0);
  });

  it('applies the cap to fixed amounts too', () => {
    const result = computeDiscount(
      voucher({ type: 'FIXED_AMOUNT', value: 800, maxDiscountAmount: 300 }),
      cart({ items: [{ productId: 'p1', quantity: 1, unitPrice: 1000 }] }),
    );
    expect(result.discountAmount).toBe(300);
  });

  it('makes shipping free without discounting the items', () => {
    const result = computeDiscount(voucher({ type: 'FREE_SHIPPING' }), cart({ shippingFee: 99 }));
    expect(result.freeShipping).toBe(true);
    expect(result.discountAmount).toBe(99);
    expect(result.finalTotal).toBe(1000);
  });

  it('multiplies quantity by unit price and keeps integers', () => {
    const result = computeDiscount(voucher({ value: 10 }), cart({
      items: [{ productId: 'p1', quantity: 3, unitPrice: 333 }],
    }));
    expect(result.subtotal).toBe(999);
    expect(result.discountAmount).toBe(99);
    expect(result.finalTotal).toBe(900);
  });

  it('never returns a negative total or discount', () => {
    const result = computeDiscount(voucher({ type: 'FIXED_AMOUNT', value: 10_000 }), cart({
      items: [{ productId: 'p1', quantity: 1, unitPrice: 100 }],
      shippingFee: 50,
    }));
    expect(result.discountAmount).toBe(100);
    expect(result.finalTotal).toBe(50);
  });

  it('ignores fractional shipping fees by flooring them', () => {
    const result = computeDiscount(voucher({ type: 'FREE_SHIPPING' }), cart({ shippingFee: 49.9 }));
    expect(result.discountAmount).toBe(49);
  });
});
