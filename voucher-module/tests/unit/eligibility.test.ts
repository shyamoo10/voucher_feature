import { describe, expect, it } from 'vitest';
import { evaluateVoucher } from '../../src/core/eligibility';
import type { UsageCounts, Voucher, VoucherContext } from '../../src/core/types';

const NOW = new Date('2026-06-01T12:00:00.000Z');

function makeVoucher(overrides: Partial<Voucher> = {}): Voucher {
  return {
    id: 'v1',
    code: 'SAVE10',
    name: 'Save 10',
    description: null,
    type: 'PERCENTAGE',
    value: 10,
    maxDiscountAmount: null,
    minOrderAmount: 0,
    startsAt: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
    status: 'ACTIVE',
    usageLimitTotal: null,
    usageLimitPerUser: null,
    eligibility: {
      productIds: [],
      categoryIds: [],
      excludedProductIds: [],
      firstOrderOnly: false,
      allowedUserIds: [],
    },
    stackable: false,
    currency: 'INR',
    createdBy: 'admin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

const context: VoucherContext = {
  userId: 'user-1',
  isFirstOrder: false,
  cart: {
    items: [{ productId: 'p1', categoryId: 'c1', quantity: 1, unitPrice: 1000 }],
    shippingFee: 50,
    currency: 'INR',
  },
};

const noUsage: UsageCounts = { total: 0, byUser: 0 };

describe('evaluateVoucher', () => {
  it('accepts a valid voucher and returns amounts', () => {
    const result = evaluateVoucher({ voucher: makeVoucher(), context, usage: noUsage, now: NOW });
    expect(result.valid).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.discountAmount).toBe(100);
    expect(result.finalTotal).toBe(950);
  });

  it('rejects an expired voucher by date', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ expiresAt: '2026-05-31T23:59:59.000Z' }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('EXPIRED');
  });

  it('rejects a voucher whose status is EXPIRED', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ status: 'EXPIRED' }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(result.reason).toBe('EXPIRED');
  });

  it('rejects a voucher that has not started yet', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ startsAt: '2026-07-01T00:00:00.000Z' }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(result.reason).toBe('NOT_STARTED');
  });

  it('treats DRAFT and PAUSED as unavailable', () => {
    for (const status of ['DRAFT', 'PAUSED'] as const) {
      const result = evaluateVoucher({
        voucher: makeVoucher({ status }),
        context,
        usage: noUsage,
        now: NOW,
      });
      expect(result.reason).toBe('PAUSED');
    }
  });

  it('reports how much is missing for the minimum order', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ minOrderAmount: 1500 }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(result.reason).toBe('MIN_ORDER_NOT_MET');
    expect(result.minOrderGap).toBe(450);
    expect(result.discountAmount).toBe(0);
    expect(result.finalTotal).toBe(1050);
  });

  it('counts shipping towards the minimum order', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ minOrderAmount: 1050 }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(result.valid).toBe(true);
  });

  it('rejects when the total usage limit is reached', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ usageLimitTotal: 5 }),
      context,
      usage: { total: 5, byUser: 1 },
      now: NOW,
    });
    expect(result.reason).toBe('USAGE_LIMIT_REACHED');
  });

  it('rejects when the per-user limit is reached', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ usageLimitPerUser: 2 }),
      context,
      usage: { total: 40, byUser: 2 },
      now: NOW,
    });
    expect(result.reason).toBe('USER_LIMIT_REACHED');
  });

  it('enforces first-order-only vouchers', () => {
    const voucher = makeVoucher({
      eligibility: { ...makeVoucher().eligibility, firstOrderOnly: true },
    });
    expect(
      evaluateVoucher({ voucher, context, usage: noUsage, now: NOW }).reason,
    ).toBe('NOT_ELIGIBLE');
    expect(
      evaluateVoucher({
        voucher,
        context: { ...context, isFirstOrder: true },
        usage: noUsage,
        now: NOW,
      }).valid,
    ).toBe(true);
  });

  it('enforces the allowed user list', () => {
    const voucher = makeVoucher({
      eligibility: { ...makeVoucher().eligibility, allowedUserIds: ['someone-else'] },
    });
    expect(evaluateVoucher({ voucher, context, usage: noUsage, now: NOW }).reason).toBe(
      'NOT_ELIGIBLE',
    );
  });

  it('rejects when no cart line is eligible', () => {
    const voucher = makeVoucher({
      eligibility: { ...makeVoucher().eligibility, productIds: ['other-product'] },
    });
    expect(evaluateVoucher({ voucher, context, usage: noUsage, now: NOW }).reason).toBe(
      'NOT_ELIGIBLE',
    );
  });

  it('rejects stacking for non-stackable vouchers only', () => {
    const cartWithOther = { ...context, appliedVoucherCodes: ['OTHER'] };
    expect(
      evaluateVoucher({ voucher: makeVoucher(), context: cartWithOther, usage: noUsage, now: NOW })
        .reason,
    ).toBe('NOT_STACKABLE');

    expect(
      evaluateVoucher({
        voucher: makeVoucher({ stackable: true }),
        context: cartWithOther,
        usage: noUsage,
        now: NOW,
      }).valid,
    ).toBe(true);

    expect(
      evaluateVoucher({
        voucher: makeVoucher(),
        context: { ...context, appliedVoucherCodes: ['SAVE10'] },
        usage: noUsage,
        now: NOW,
      }).valid,
    ).toBe(true);
  });

  it('rejects a cart in another currency', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher(),
      context: { ...context, cart: { ...context.cart, currency: 'USD' } },
      usage: noUsage,
      now: NOW,
    });
    expect(result.reason).toBe('NOT_ELIGIBLE');
  });

  it('prefers PAUSED over EXPIRED and EXPIRED over limits', () => {
    const paused = evaluateVoucher({
      voucher: makeVoucher({ status: 'PAUSED', expiresAt: '2020-01-01T00:00:00.000Z' }),
      context,
      usage: noUsage,
      now: NOW,
    });
    expect(paused.reason).toBe('PAUSED');

    const expired = evaluateVoucher({
      voucher: makeVoucher({ expiresAt: '2020-01-01T00:00:00.000Z', usageLimitTotal: 1 }),
      context,
      usage: { total: 1, byUser: 1 },
      now: NOW,
    });
    expect(expired.reason).toBe('EXPIRED');
  });

  it('returns a zero discount for free shipping when shipping is free', () => {
    const result = evaluateVoucher({
      voucher: makeVoucher({ type: 'FREE_SHIPPING', value: 0 }),
      context: { ...context, cart: { ...context.cart, shippingFee: 0 } },
      usage: noUsage,
      now: NOW,
    });
    expect(result.valid).toBe(true);
    expect(result.freeShipping).toBe(true);
    expect(result.discountAmount).toBe(0);
    expect(result.finalTotal).toBe(1000);
  });
});
