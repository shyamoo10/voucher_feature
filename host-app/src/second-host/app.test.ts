import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createSecondHost } from './app';

const cart = {
  items: [{ productId: 'sku-1', categoryId: 'misc', quantity: 1, unitPrice: 50000 }],
  subtotal: 50000,
  shippingFee: 0,
  currency: 'INR',
};

describe('second host', () => {
  it('serves validate, redeem and release through the module alone', async () => {
    const { app, voucher } = createSecondHost();

    // Admin provisioning happens in-process, as checkout code would.
    await voucher.service.create(
      {
        code: 'SECONDHOST',
        name: 'Second host voucher',
        type: 'PERCENTAGE',
        value: 10,
        status: 'ACTIVE',
        startsAt: '2025-01-01T00:00:00.000Z',
      },
      { userId: 'second-host-owner', isAdmin: true },
    );

    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/vouchers`;

    try {
      const validated = await fetch(`${base}/validate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'secondhost', cart }),
      });
      expect(validated.status).toBe(200);
      expect(await validated.json()).toMatchObject({
        valid: true,
        discountAmount: 5000,
        finalTotal: 45000,
      });

      const redeemed = await fetch(`${base}/redeem`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'SECONDHOST', orderId: 'second-host-order', cart }),
      });
      expect(redeemed.status).toBe(201);

      const released = await fetch(`${base}/release`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderId: 'second-host-order' }),
      });
      expect(released.status).toBe(200);
      expect(await released.json()).toMatchObject({ released: true });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('keeps admin routes closed to the fake non-admin user', async () => {
    const { app } = createSecondHost();
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/vouchers/admin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          code: 'NOPE',
          name: 'Nope',
          type: 'PERCENTAGE',
          value: 10,
          status: 'ACTIVE',
        }),
      });
      expect(response.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
