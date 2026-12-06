import { describe, expect, it } from 'vitest';
import { createMemoryVoucherRepository } from '../../src/adapters/db/memory';
import type { VoucherService } from '../../src/core/ports';
import { createVoucherService } from '../../src/core/service';
import type { AuthActor, VoucherContext } from '../../src/core/types';

const admin: AuthActor = { userId: 'admin-1', isAdmin: true };

function context(userId: string): VoucherContext {
  return {
    userId,
    isFirstOrder: false,
    cart: {
      items: [{ productId: 'p1', quantity: 1, unitPrice: 1000 }],
      shippingFee: 0,
      currency: 'INR',
    },
  };
}

function service(): VoucherService {
  return createVoucherService({
    repository: createMemoryVoucherRepository(),
    config: { enabled: true, maxBulkGenerate: 10 },
    clock: () => new Date('2026-06-01T12:00:00.000Z'),
  });
}

describe('concurrent redemption', () => {
  it('never exceeds the total usage limit', async () => {
    const vouchers = service();
    const voucher = await vouchers.create(
      {
        code: 'LIMITED',
        name: 'Limited',
        type: 'FIXED_AMOUNT',
        value: 100,
        status: 'ACTIVE',
        startsAt: '2026-01-01T00:00:00.000Z',
        usageLimitTotal: 5,
      },
      admin,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, index) =>
        vouchers.redeem({
          code: 'LIMITED',
          orderId: `order-${index}`,
          context: context(`user-${index}`),
        }),
      ),
    );

    const success = results.filter((result) => result.status === 'fulfilled');
    const failures = results.filter((result) => result.status === 'rejected');
    expect(success).toHaveLength(5);
    expect(failures).toHaveLength(25);
    for (const failure of failures) {
      expect((failure as PromiseRejectedResult).reason).toMatchObject({
        code: 'USAGE_LIMIT_REACHED',
      });
    }

    const detail = await vouchers.get(voucher.id, admin);
    expect(detail.stats.total).toBe(5);
    expect(detail.stats.totalDiscountAmount).toBe(500);
  });

  it('never exceeds the per-user limit when the same user races', async () => {
    const vouchers = service();
    await vouchers.create(
      {
        code: 'PERUSER',
        name: 'Per user',
        type: 'PERCENTAGE',
        value: 10,
        status: 'ACTIVE',
        startsAt: '2026-01-01T00:00:00.000Z',
        usageLimitPerUser: 2,
      },
      admin,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) =>
        vouchers.redeem({
          code: 'PERUSER',
          orderId: `same-user-order-${index}`,
          context: context('user-1'),
        }),
      ),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    expect(
      results.filter(
        (result) =>
          result.status === 'rejected' &&
          (result as PromiseRejectedResult).reason.code === 'USER_LIMIT_REACHED',
      ),
    ).toHaveLength(8);
  });
});
