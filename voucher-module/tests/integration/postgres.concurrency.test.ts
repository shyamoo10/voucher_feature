import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  createPostgresVoucherRepository,
  migrateVoucherSchema,
} from '../../src/adapters/db/postgres';
import type { VoucherService } from '../../src/core/ports';
import { createVoucherService } from '../../src/core/service';
import type { AuthActor, VoucherContext } from '../../src/core/types';

const databaseUrl = process.env.DATABASE_URL;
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

/**
 * The same races as `concurrency.test.ts`, but against a real database so the
 * row lock and the unique `order_id` index are exercised, not just the
 * single-threaded in-memory adapter. Skipped unless DATABASE_URL is set.
 */
describe.skipIf(!databaseUrl)('postgres concurrent redemptions', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    await migrateVoucherSchema(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE voucher_redemptions, voucher_vouchers');
  });

  function service(): VoucherService {
    return createVoucherService({
      repository: createPostgresVoucherRepository(pool),
      config: { enabled: true, maxBulkGenerate: 10 },
      clock: () => new Date('2026-06-01T12:00:00.000Z'),
    });
  }

  it('stops at usage_limit_total under 50 parallel redeems', async () => {
    const vouchers = service();
    const voucher = await vouchers.create(
      {
        code: 'TOTAL5',
        name: 'Total five',
        type: 'FIXED_AMOUNT',
        value: 100,
        status: 'ACTIVE',
        startsAt: '2026-01-01T00:00:00.000Z',
        usageLimitTotal: 5,
      },
      admin,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, index) =>
        vouchers.redeem({
          code: 'TOTAL5',
          orderId: `limit-order-${index}`,
          context: context(`limit-user-${index}`),
        }),
      ),
    );

    const successes = results.filter((result) => result.status === 'fulfilled');
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(successes).toHaveLength(5);
    expect(failures).toHaveLength(45);
    for (const failure of failures) {
      expect(failure.reason).toMatchObject({ code: 'USAGE_LIMIT_REACHED' });
    }

    const rows = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM voucher_redemptions WHERE voucher_id = $1',
      [voucher.id],
    );
    expect(rows.rows[0]?.count).toBe('5');
    const detail = await vouchers.get(voucher.id, admin);
    expect(detail.stats.total).toBe(5);
  });

  it('keeps exactly one row for 20 parallel redeems of the same order', async () => {
    const vouchers = service();
    const voucher = await vouchers.create(
      {
        code: 'ONEPERORDER',
        name: 'One per order',
        type: 'FIXED_AMOUNT',
        value: 100,
        status: 'ACTIVE',
        startsAt: '2026-01-01T00:00:00.000Z',
      },
      admin,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        vouchers.redeem({
          code: 'ONEPERORDER',
          orderId: 'same-order',
          context: context('same-user'),
        }),
      ),
    );

    for (const result of results) {
      expect(result.status).toBe('fulfilled');
    }
    const redemptionIds = new Set(
      results.map((result) =>
        result.status === 'fulfilled' ? result.value.redemption.id : null,
      ),
    );
    expect(redemptionIds.size).toBe(1);

    const rows = await pool.query(
      "SELECT id FROM voucher_redemptions WHERE order_id = 'same-order'",
    );
    expect(rows.rowCount).toBe(1);
    const detail = await vouchers.get(voucher.id, admin);
    expect(detail.stats.total).toBe(1);
  });

  it('stops at usage_limit_per_user under 20 parallel orders for one user', async () => {
    const vouchers = service();
    const voucher = await vouchers.create(
      {
        code: 'PERUSER1',
        name: 'One per user',
        type: 'PERCENTAGE',
        value: 10,
        status: 'ACTIVE',
        startsAt: '2026-01-01T00:00:00.000Z',
        usageLimitPerUser: 1,
      },
      admin,
    );

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) =>
        vouchers.redeem({
          code: 'PERUSER1',
          orderId: `per-user-order-${index}`,
          context: context('single-user'),
        }),
      ),
    );

    const successes = results.filter((result) => result.status === 'fulfilled');
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(19);
    for (const failure of failures) {
      expect(failure.reason).toMatchObject({ code: 'USER_LIMIT_REACHED' });
    }

    const rows = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM voucher_redemptions WHERE voucher_id = $1',
      [voucher.id],
    );
    expect(rows.rows[0]?.count).toBe('1');
  });
});
