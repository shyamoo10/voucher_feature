import assert from 'node:assert/strict';
import { isVoucherError } from '../core/errors';
import type { ClaimInput, VoucherRepository } from '../core/ports';
import type { Voucher } from '../core/types';

/**
 * Shared repository contract.
 *
 * Any new adapter (Prisma, TypeORM, MongoDB, ...) must pass every case here.
 * The cases use only the `VoucherRepository` port, so they stay honest about
 * what an adapter has to support. Import them from `voucher-module/testing`.
 *
 *   for (const contractCase of repositoryContractCases) {
 *     it(contractCase.name, () => contractCase.run(() => createMyRepository()));
 *   }
 */
export type RepositoryFactory = () => VoucherRepository | Promise<VoucherRepository>;

export interface RepositoryContractCase {
  name: string;
  run: (createRepository: RepositoryFactory) => Promise<void>;
}

export function sampleVoucher(overrides: Partial<Voucher> = {}): Voucher {
  const timestamp = '2026-01-01T00:00:00.000Z';
  return {
    id: 'voucher-default',
    code: 'SAVE10',
    campaign: null,
    name: 'Save 10',
    description: null,
    type: 'PERCENTAGE',
    value: 10,
    maxDiscountAmount: null,
    minOrderAmount: 0,
    startsAt: timestamp,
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
    createdBy: 'admin-1',
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
    ...overrides,
  };
}

export function sampleClaim(
  overrides: Partial<ClaimInput> & Pick<ClaimInput, 'voucherId' | 'orderId' | 'userId'>,
): ClaimInput {
  return {
    redemptionId: `redemption-${overrides.orderId}`,
    code: 'SAVE10',
    discountAmount: 100,
    currency: 'INR',
    status: 'REDEEMED',
    now: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  };
}

async function expectVoucherError(
  action: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    assert.ok(isVoucherError(error), `expected VoucherError, got ${String(error)}`);
    assert.equal((error as import('../core/errors').VoucherError).code, code);
    return;
  }
  assert.fail(`expected VoucherError with code ${code}`);
}

export const repositoryContractCases: RepositoryContractCase[] = [
  {
    name: 'creates vouchers and finds them by code regardless of case',
    async run(createRepository) {
      const repository = await createRepository();
      const created = await repository.create(sampleVoucher());

      assert.equal(created.code, 'SAVE10');
      const found = await repository.findByCode('save10');
      assert.equal(found?.id, created.id);
      const byId = await repository.findById(created.id);
      assert.equal(byId?.id, created.id);
    },
  },
  {
    name: 'rejects a duplicate code, including different casing',
    async run(createRepository) {
      const repository = await createRepository();
      await repository.create(sampleVoucher());
      await expectVoucherError(
        () => repository.create(sampleVoucher({ id: 'second', code: 'save10' })),
        'CODE_TAKEN',
      );
    },
  },
  {
    name: 'updates mutable fields and refuses a duplicate code',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher());
      await repository.create(sampleVoucher({ id: 'other', code: 'OTHER' }));

      const updated = await repository.update(
        voucher.id,
        { name: 'Renamed', value: 25 },
        new Date('2026-01-03T00:00:00.000Z'),
      );
      assert.equal(updated?.name, 'Renamed');
      assert.equal(updated?.value, 25);
      assert.equal(updated?.updatedAt, '2026-01-03T00:00:00.000Z');

      await expectVoucherError(
        () => repository.update(voucher.id, { code: 'other' }, new Date()),
        'CODE_TAKEN',
      );
    },
  },
  {
    name: 'lists with search, filters and pagination',
    async run(createRepository) {
      const repository = await createRepository();
      await repository.create(
        sampleVoucher({ id: 'a', code: 'WELCOME10', name: 'Welcome ten' }),
      );
      await repository.create(
        sampleVoucher({ id: 'b', code: 'FLAT100', name: 'Flat hundred', status: 'PAUSED' }),
      );
      await repository.create(
        sampleVoucher({ id: 'c', code: 'SHIPFREE', name: 'Free shipping', type: 'FREE_SHIPPING', value: 0 }),
      );

      const all = await repository.list({ page: 1, pageSize: 2 });
      assert.equal(all.total, 3);
      assert.equal(all.items.length, 2);

      const secondPage = await repository.list({ page: 2, pageSize: 2 });
      assert.equal(secondPage.items.length, 1);

      const paused = await repository.list({ page: 1, pageSize: 10, status: 'PAUSED' });
      assert.deepEqual(
        paused.items.map((voucher) => voucher.code),
        ['FLAT100'],
      );

      const searched = await repository.list({ page: 1, pageSize: 10, search: 'welcome' });
      assert.deepEqual(
        searched.items.map((voucher) => voucher.code),
        ['WELCOME10'],
      );
    },
  },
  {
    name: 'soft delete hides a voucher from findByCode and list but keeps the row',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher());

      const deleted = await repository.softDelete(
        voucher.id,
        new Date('2026-01-05T00:00:00.000Z'),
      );
      assert.equal(deleted, true);
      assert.equal(await repository.softDelete(voucher.id, new Date()), false);

      assert.equal(await repository.findByCode('SAVE10'), null);
      const listed = await repository.list({ page: 1, pageSize: 10 });
      assert.equal(listed.total, 0);

      const row = await repository.findById(voucher.id);
      assert.equal(row?.deletedAt, '2026-01-05T00:00:00.000Z');
    },
  },
  {
    name: 'claim records a redemption once per order',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher());

      const first = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      assert.equal(first.outcome, 'CLAIMED');
      if (first.outcome !== 'CLAIMED') return;
      assert.equal(first.redemption.discountAmount, 100);
      assert.equal(first.redemption.status, 'REDEEMED');

      const repeat = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      assert.equal(repeat.outcome, 'ALREADY_CLAIMED');

      const usage = await repository.usageCounts(voucher.id, 'user-1');
      assert.deepEqual(usage, { total: 1, byUser: 1 });
      const redemptions = await repository.listRedemptions(voucher.id, 1, 10);
      assert.equal(redemptions.total, 1);
    },
  },
  {
    name: 'enforces the total usage limit',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher({ usageLimitTotal: 1 }));

      const first = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      assert.equal(first.outcome, 'CLAIMED');

      const second = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-2', userId: 'user-2' }),
      );
      assert.equal(second.outcome, 'TOTAL_LIMIT_REACHED');

      const usage = await repository.usageCounts(voucher.id, 'user-2');
      assert.equal(usage.total, 1);
    },
  },
  {
    name: 'enforces the per-user usage limit without limiting other users',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher({ usageLimitPerUser: 1 }));

      const first = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      assert.equal(first.outcome, 'CLAIMED');

      const sameUser = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-2', userId: 'user-1' }),
      );
      assert.equal(sameUser.outcome, 'USER_LIMIT_REACHED');

      const otherUser = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-3', userId: 'user-2' }),
      );
      assert.equal(otherUser.outcome, 'CLAIMED');
    },
  },
  {
    name: 'concurrent claims never exceed the total limit',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher({ usageLimitTotal: 5 }));

      const results = await Promise.all(
        Array.from({ length: 25 }, (_, index) =>
          repository.claim(
            sampleClaim({
              voucherId: voucher.id,
              orderId: `concurrent-${index}`,
              userId: `user-${index}`,
            }),
          ),
        ),
      );

      const claimed = results.filter((result) => result.outcome === 'CLAIMED').length;
      assert.equal(claimed, 5);
      const usage = await repository.usageCounts(voucher.id, 'user-0');
      assert.equal(usage.total, 5);
    },
  },
  {
    name: 'release frees quota and is idempotent',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher({ usageLimitTotal: 1 }));

      await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      const blocked = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-2', userId: 'user-2' }),
      );
      assert.equal(blocked.outcome, 'TOTAL_LIMIT_REACHED');

      const released = await repository.release(
        'order-1',
        new Date('2026-01-04T00:00:00.000Z'),
      );
      assert.equal(released.outcome, 'RELEASED');
      if (released.outcome === 'RELEASED') {
        assert.equal(released.redemption.status, 'RELEASED');
        assert.equal(released.redemption.releasedAt, '2026-01-04T00:00:00.000Z');
      }

      const secondRelease = await repository.release('order-1', new Date());
      assert.equal(secondRelease.outcome, 'ALREADY_RELEASED');

      const retried = await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-2', userId: 'user-2' }),
      );
      assert.equal(retried.outcome, 'CLAIMED');
    },
  },
  {
    name: 're-claiming a released order updates the same row',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher());

      await repository.claim(
        sampleClaim({ voucherId: voucher.id, orderId: 'order-1', userId: 'user-1' }),
      );
      await repository.release('order-1', new Date());
      const again = await repository.claim(
        sampleClaim({
          voucherId: voucher.id,
          orderId: 'order-1',
          userId: 'user-1',
          discountAmount: 250,
        }),
      );
      assert.equal(again.outcome, 'CLAIMED');
      assert.equal(again.outcome === 'CLAIMED' ? again.redemption.status : null, 'REDEEMED');
      assert.equal(again.outcome === 'CLAIMED' ? again.redemption.discountAmount : 0, 250);

      const redemptions = await repository.listRedemptions(voucher.id, 1, 10);
      assert.equal(redemptions.total, 1);
      const usage = await repository.usageCounts(voucher.id, 'user-1');
      assert.equal(usage.total, 1);
    },
  },
  {
    name: 're-claiming a released order rewrites its voucher, user and currency',
    async run(createRepository) {
      const repository = await createRepository();
      const first = await repository.create(sampleVoucher());
      const second = await repository.create(
        sampleVoucher({ id: 'voucher-second', code: 'SECOND', type: 'FIXED_AMOUNT', value: 500 }),
      );

      await repository.claim(
        sampleClaim({ voucherId: first.id, orderId: 'order-reassign', userId: 'user-a' }),
      );
      await repository.release('order-reassign', new Date('2026-01-03T00:00:00.000Z'));

      const again = await repository.claim(
        sampleClaim({
          voucherId: second.id,
          code: second.code,
          orderId: 'order-reassign',
          userId: 'user-b',
          discountAmount: 420,
          currency: 'USD',
        }),
      );
      assert.equal(again.outcome, 'CLAIMED');
      if (again.outcome !== 'CLAIMED') return;
      assert.equal(again.redemption.voucherId, second.id);
      assert.equal(again.redemption.userId, 'user-b');
      assert.equal(again.redemption.currency, 'USD');

      const stored = await repository.findRedemptionByOrderId('order-reassign');
      assert.equal(stored?.voucherId, second.id);
      assert.equal(stored?.userId, 'user-b');
      assert.equal(stored?.currency, 'USD');
      assert.equal(stored?.discountAmount, 420);
      assert.equal(stored?.status, 'REDEEMED');

      // The one row now belongs to the new voucher and user.
      assert.deepEqual(await repository.usageCounts(first.id, 'user-a'), { total: 0, byUser: 0 });
      assert.deepEqual(await repository.usageCounts(second.id, 'user-b'), { total: 1, byUser: 1 });
      assert.equal((await repository.listRedemptions(first.id, 1, 10)).total, 0);
      assert.equal((await repository.listRedemptions(second.id, 1, 10)).total, 1);
    },
  },
  {
    name: 'reports stats and lists redemptions',
    async run(createRepository) {
      const repository = await createRepository();
      const voucher = await repository.create(sampleVoucher());

      await repository.claim(
        sampleClaim({
          voucherId: voucher.id,
          orderId: 'order-1',
          userId: 'user-1',
          discountAmount: 100,
        }),
      );
      await repository.claim(
        sampleClaim({
          voucherId: voucher.id,
          orderId: 'order-2',
          userId: 'user-2',
          discountAmount: 300,
        }),
      );
      await repository.release('order-2', new Date());

      const stats = await repository.stats(voucher.id);
      assert.equal(stats.redeemed, 1);
      assert.equal(stats.released, 1);
      assert.equal(stats.reserved, 0);
      assert.equal(stats.total, 1);
      assert.equal(stats.totalDiscountAmount, 100);

      const redemptions = await repository.listRedemptions(voucher.id, 1, 10);
      assert.equal(redemptions.total, 2);
      assert.equal(redemptions.items[0]?.orderId !== undefined, true);
    },
  },
  {
    name: 'stores campaign labels, filters by them and reports per campaign',
    async run(createRepository) {
      const repository = await createRepository();
      const shared = await repository.create(
        sampleVoucher({ id: 'blc-shared', code: 'BLC10', campaign: 'BLUE_LIGHT_CARD' }),
      );
      await repository.create(
        sampleVoucher({
          id: 'blc-unique',
          code: 'BLC-U-0001',
          campaign: 'BLUE_LIGHT_CARD',
          usageLimitTotal: 1,
        }),
      );
      await repository.create(
        sampleVoucher({ id: 'other', code: 'OTHER', campaign: 'OTHER_CAMPAIGN' }),
      );

      const filtered = await repository.list({
        page: 1,
        pageSize: 10,
        campaign: 'blue_light_card',
      });
      assert.equal(filtered.total, 2);
      assert.deepEqual(filtered.items.map((voucher) => voucher.code).sort(), [
        'BLC-U-0001',
        'BLC10',
      ]);

      const updated = await repository.update(
        shared.id,
        { campaign: 'MOVED' },
        new Date('2026-01-04T00:00:00.000Z'),
      );
      assert.equal(updated?.campaign, 'MOVED');

      await repository.claim(
        sampleClaim({ voucherId: shared.id, orderId: 'campaign-order', userId: 'user-1' }),
      );

      const summaries = await repository.campaignSummaries();
      const moved = summaries.find((summary) => summary.campaign === 'MOVED');
      assert.equal(moved?.totalCodes, 1);
      assert.equal(moved?.activeCodes, 1);
      assert.equal(moved?.unusedCodes, 0);
      assert.equal(moved?.redeemed, 1);
      assert.equal(moved?.released, 0);
      assert.equal(moved?.totalDiscountAmount, 100);

      const untouched = summaries.find(
        (summary) => summary.campaign === 'BLUE_LIGHT_CARD',
      );
      assert.equal(untouched?.totalCodes, 1);
      assert.equal(untouched?.unusedCodes, 1);
      assert.equal(untouched?.redeemed, 0);

      const codes = await repository.campaignCodeRows('blue_light_card');
      assert.deepEqual(
        codes.map((row) => row.code),
        ['BLC-U-0001'],
      );
      assert.equal(codes[0]?.redemptions, 0);
      assert.equal(codes[0]?.usageLimitTotal, 1);

      await repository.release('campaign-order', new Date('2026-01-05T00:00:00.000Z'));

      const afterRelease = (await repository.campaignSummaries()).find(
        (summary) => summary.campaign === 'MOVED',
      );
      assert.equal(afterRelease?.redeemed, 0);
      assert.equal(afterRelease?.released, 1);
      assert.equal(afterRelease?.unusedCodes, 1);

      const redemptions = await repository.campaignRedemptionRows('MOVED');
      assert.equal(redemptions.length, 1);
      assert.equal(redemptions[0]?.code, 'BLC10');
      assert.equal(redemptions[0]?.status, 'RELEASED');
      assert.equal(redemptions[0]?.releasedAt, '2026-01-05T00:00:00.000Z');
    },
  },
  {
    name: 'refuses a second, different voucher for the same order',
    async run(createRepository) {
      const repository = await createRepository();
      const first = await repository.create(sampleVoucher());
      const second = await repository.create(
        sampleVoucher({ id: 'voucher-second', code: 'SECOND', type: 'FIXED_AMOUNT', value: 500 }),
      );

      await repository.claim(
        sampleClaim({ voucherId: first.id, orderId: 'order-1', userId: 'user-1' }),
      );

      await expectVoucherError(
        () =>
          repository.claim(
            sampleClaim({ voucherId: second.id, orderId: 'order-1', userId: 'user-1' }),
          ),
        'NOT_ELIGIBLE',
      );
    },
  },
];
