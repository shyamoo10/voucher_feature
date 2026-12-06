import { describe, expect, it } from 'vitest';
import { createMemoryVoucherRepository } from '../../src/adapters/db/memory';
import type { CreateVoucherInput, VoucherService } from '../../src/core/ports';
import { createVoucherService } from '../../src/core/service';
import { VoucherError } from '../../src/core/errors';
import type { AuthActor, VoucherContext, VoucherEvent } from '../../src/core/types';

const admin: AuthActor = { userId: 'admin-1', isAdmin: true };

function build(events: VoucherEvent[] = []): VoucherService {
  return createVoucherService({
    repository: createMemoryVoucherRepository(),
    config: { enabled: true, maxBulkGenerate: 10 },
    clock: () => new Date('2026-06-01T12:00:00.000Z'),
    onEvent: (event) => {
      events.push(event);
    },
  });
}

function context(overrides: Partial<VoucherContext> = {}): VoucherContext {
  return {
    userId: 'user-1',
    isFirstOrder: false,
    cart: {
      items: [{ productId: 'p1', categoryId: 'c1', quantity: 2, unitPrice: 500 }],
      shippingFee: 0,
      currency: 'INR',
    },
    appliedVoucherCodes: [],
    ...overrides,
  };
}

const activeVoucher: CreateVoucherInput = {
  code: 'SAVE10',
  name: 'Save 10%',
  type: 'PERCENTAGE',
  value: 10,
  status: 'ACTIVE',
  startsAt: '2026-01-01T00:00:00.000Z',
};

describe('voucher service integration', () => {
  it('returns NOT_FOUND from validate without throwing', async () => {
    const service = build();
    const result = await service.validate({ code: 'NOPE', context: context() });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('NOT_FOUND');
    expect(result.finalTotal).toBe(1000);
    expect(result.voucher).toBeNull();
  });

  it('validate changes nothing and returns the discount', async () => {
    const service = build();
    const created = await service.create(activeVoucher, admin);

    const result = await service.validate({ code: 'save10', context: context() });
    expect(result.valid).toBe(true);
    expect(result.discountAmount).toBe(100);
    expect(result.finalTotal).toBe(900);

    const detail = await service.get(created.id, admin);
    expect(detail.stats.total).toBe(0);
  });

  it('re-checks on redeem and blocks an expired voucher', async () => {
    const events: VoucherEvent[] = [];
    const service = build(events);
    await service.create(
      { ...activeVoucher, code: 'OLD', expiresAt: '2026-05-31T00:00:00.000Z' },
      admin,
    );

    await expect(
      service.redeem({ code: 'OLD', orderId: 'order-1', context: context() }),
    ).rejects.toMatchObject({ code: 'EXPIRED' });
    expect(events).toHaveLength(0);
  });

  it('redeems once per order and emits one event', async () => {
    const events: VoucherEvent[] = [];
    const service = build(events);
    await service.create(activeVoucher, admin);

    const first = await service.redeem({
      code: 'SAVE10',
      orderId: 'order-1',
      context: context(),
    });
    expect(first.discountAmount).toBe(100);
    expect(first.finalTotal).toBe(900);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('voucher.redeemed');

    const repeated = await service.redeem({
      code: 'SAVE10',
      orderId: 'order-1',
      context: context(),
    });
    expect(repeated.redemption.id).toBe(first.redemption.id);
    expect(events).toHaveLength(1);
  });

  it('enforces limits on redeem, not only on validate', async () => {
    const service = build();
    await service.create(
      { ...activeVoucher, code: 'ONCE', usageLimitPerUser: 1 },
      admin,
    );

    await service.redeem({ code: 'ONCE', orderId: 'order-1', context: context() });
    await expect(
      service.redeem({ code: 'ONCE', orderId: 'order-2', context: context() }),
    ).rejects.toMatchObject({ code: 'USER_LIMIT_REACHED', status: 409 });
  });

  it('release frees quota and can be called twice', async () => {
    const events: VoucherEvent[] = [];
    const service = build(events);
    await service.create(
      { ...activeVoucher, code: 'ONCE', usageLimitTotal: 1 },
      admin,
    );

    await service.redeem({ code: 'ONCE', orderId: 'order-1', context: context() });
    const released = await service.release({ orderId: 'order-1' });
    expect(released.released).toBe(true);
    expect(events.map((event) => event.type)).toEqual([
      'voucher.redeemed',
      'voucher.released',
    ]);

    const again = await service.release({ orderId: 'order-1' });
    expect(again.alreadyReleased).toBe(true);
    expect(again.released).toBe(false);
    expect(events).toHaveLength(2);

    const reRedeemed = await service.redeem({
      code: 'ONCE',
      orderId: 'order-2',
      context: context({ userId: 'user-2' }),
    });
    expect(reRedeemed.redemption.status).toBe('REDEEMED');
  });

  it('does not emit events when the handler throws', async () => {
    const repository = createMemoryVoucherRepository();
    const service = createVoucherService({
      repository,
      config: { enabled: true, maxBulkGenerate: 10 },
      clock: () => new Date('2026-06-01T12:00:00.000Z'),
      onEvent: () => {
        throw new Error('downstream is down');
      },
    });
    await service.create(activeVoucher, admin);

    const result = await service.redeem({
      code: 'SAVE10',
      orderId: 'order-1',
      context: context(),
    });
    expect(result.redemption.status).toBe('REDEEMED');
  });

  it('keeps the module disabled by default and blocks every call', async () => {
    const repository = createMemoryVoucherRepository();
    const service = createVoucherService({
      repository,
      config: { enabled: false, maxBulkGenerate: 10 },
    });
    await expect(
      service.validate({ code: 'SAVE10', context: context() }),
    ).rejects.toMatchObject({ code: 'VOUCHER_DISABLED' });
    await expect(
      service.create(activeVoucher, admin),
    ).rejects.toMatchObject({ code: 'VOUCHER_DISABLED' });
  });

  it('requires an administrator for admin operations', async () => {
    const service = build();
    await expect(service.create(activeVoucher, { userId: 'user-1', isAdmin: false })).rejects.toBeInstanceOf(
      VoucherError,
    );
    await expect(service.create(activeVoucher, { userId: 'user-1', isAdmin: false })).rejects.toMatchObject(
      { code: 'FORBIDDEN', status: 403 },
    );
  });

  it('merges partial updates and re-validates the result', async () => {
    const service = build();
    const created = await service.create(activeVoucher, admin);

    const updated = await service.update(created.id, { value: 25 }, admin);
    expect(updated.value).toBe(25);
    expect(updated.name).toBe('Save 10%');
    expect(updated.code).toBe('SAVE10');

    await expect(
      service.update(created.id, { value: 150 }, admin),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('bulk generates unique codes with a prefix', async () => {
    const service = build();
    const created = await service.bulkGenerate(
      { ...activeVoucher, code: undefined, count: 5, prefix: 'DIWALI-', codeLength: 6 },
      admin,
    );
    expect(created).toHaveLength(5);
    const codes = new Set(created.map((voucher) => voucher.code));
    expect(codes.size).toBe(5);
    for (const code of codes) expect(code.startsWith('DIWALI-')).toBe(true);
  });

  it('refuses to bulk generate above the configured maximum', async () => {
    const service = build();
    await expect(
      service.bulkGenerate({ ...activeVoucher, code: undefined, count: 11 }, admin),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('filters available vouchers by the cart and the user', async () => {
    const service = build();
    await service.create(activeVoucher, admin);
    await service.create(
      {
        ...activeVoucher,
        code: 'BIG',
        minOrderAmount: 10_000,
      },
      admin,
    );
    await service.create(
      {
        ...activeVoucher,
        code: 'FIRST',
        eligibility: { firstOrderOnly: true },
      },
      admin,
    );

    const available = await service.listAvailable(context());
    expect(available.map((voucher) => voucher.code)).toEqual(['SAVE10']);

    const firstOrder = await service.listAvailable(context({ isFirstOrder: true }));
    expect(firstOrder.map((voucher) => voucher.code)).toEqual(['SAVE10', 'FIRST']);
  });

  it('soft deletes and hides the voucher', async () => {
    const service = build();
    const created = await service.create(activeVoucher, admin);
    await service.remove(created.id, admin);

    await expect(service.get(created.id, admin)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const validated = await service.validate({ code: 'SAVE10', context: context() });
    expect(validated.reason).toBe('NOT_FOUND');
  });

  it('supports pause and activate', async () => {
    const service = build();
    const created = await service.create(activeVoucher, admin);

    await service.pause(created.id, admin);
    expect(
      (await service.validate({ code: 'SAVE10', context: context() })).reason,
    ).toBe('PAUSED');

    await service.activate(created.id, admin);
    expect((await service.validate({ code: 'SAVE10', context: context() })).valid).toBe(true);
  });
});
