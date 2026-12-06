import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { createVoucherModule, isVoucherEnabled } from '../src/createVoucherModule';
import { createMemoryVoucherRepository } from '../src/adapters/db/memory';

describe('feature flag', () => {
  it('parses VOUCHER_ENABLED as off by default', () => {
    expect(isVoucherEnabled(undefined)).toBe(false);
    expect(isVoucherEnabled('')).toBe(false);
    expect(isVoucherEnabled('false')).toBe(false);
    expect(isVoucherEnabled('0')).toBe(false);
    expect(isVoucherEnabled('true')).toBe(true);
    expect(isVoucherEnabled('1')).toBe(true);
    expect(isVoucherEnabled('ON')).toBe(true);
  });

  it('mounts a 404 router and blocks service calls when disabled', async () => {
    const voucher = createVoucherModule({
      db: createMemoryVoucherRepository(),
      getUser: () => ({ userId: 'admin', isAdmin: true }),
      config: { enabled: false },
    });
    expect(voucher.enabled).toBe(false);

    const app = express();
    app.use(express.json());
    app.use('/api/v1/vouchers', voucher.router);
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/vouchers/validate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'X', cart: { items: [] } }),
      });
      expect(response.status).toBe(404);
      expect((await response.json()).error.code).toBe('VOUCHER_DISABLED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    await expect(
      voucher.service.validate({
        code: 'X',
        context: { userId: 'u', isFirstOrder: false, cart: { items: [], shippingFee: 0 } },
      }),
    ).rejects.toMatchObject({ code: 'VOUCHER_DISABLED' });
  });
});
