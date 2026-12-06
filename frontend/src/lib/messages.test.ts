import { describe, expect, it } from 'vitest';
import { describeApiError, describeReason } from './messages';
import type { ValidationResult, VoucherSummary } from './types';

const voucher: VoucherSummary = {
  id: 'v1',
  code: 'SAVE200',
  name: '₹200 off',
  description: null,
  type: 'FIXED_AMOUNT',
  value: 20000,
  maxDiscountAmount: null,
  minOrderAmount: 150000,
  currency: 'INR',
  startsAt: '2025-01-01T00:00:00.000Z',
  expiresAt: null,
  stackable: false,
  usageLimitTotal: null,
  usageLimitPerUser: null,
};

const result: ValidationResult = {
  valid: false,
  discountAmount: 0,
  freeShipping: false,
  finalTotal: 100000,
  reason: 'MIN_ORDER_NOT_MET',
  minOrderGap: 50000,
  voucher,
};

describe('describeReason', () => {
  it('says the voucher was applied for a null reason', () => {
    expect(describeReason(null)).toMatch(/applied/i);
  });

  it('tells the shopper how much more to spend', () => {
    expect(describeReason('MIN_ORDER_NOT_MET', result)).toContain('₹500.00');
    expect(describeReason('MIN_ORDER_NOT_MET', result)).toMatch(/more/i);
  });

  it('has a friendly message for every reason', () => {
    for (const reason of [
      'EXPIRED',
      'NOT_STARTED',
      'MIN_ORDER_NOT_MET',
      'USAGE_LIMIT_REACHED',
      'USER_LIMIT_REACHED',
      'NOT_ELIGIBLE',
      'NOT_FOUND',
      'PAUSED',
      'NOT_STACKABLE',
    ] as const) {
      expect(describeReason(reason, result).length).toBeGreaterThan(10);
    }
  });

  it('explains rate limiting', () => {
    const error = Object.assign(new Error('Too many requests'), { code: 'RATE_LIMITED' });
    expect(describeApiError(error)).toMatch(/too many/i);
  });
});
