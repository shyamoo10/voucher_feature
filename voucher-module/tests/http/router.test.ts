import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import { describe, expect, it } from 'vitest';
import { createVoucherRouter, type RateLimitHook } from '../../src/adapters/http/express';
import { createMemoryVoucherRepository } from '../../src/adapters/db/memory';
import { VoucherError } from '../../src/core/errors';
import type { VoucherService } from '../../src/core/ports';
import { createVoucherService } from '../../src/core/service';

const NOW = new Date('2026-06-01T12:00:00.000Z');

const validVoucher = {
  code: 'SAVE10',
  name: 'Save 10%',
  type: 'PERCENTAGE',
  value: 10,
  status: 'ACTIVE',
  startsAt: '2026-01-01T00:00:00.000Z',
};

const cart = {
  items: [{ productId: 'p1', categoryId: 'c1', quantity: 2, unitPrice: 500 }],
  subtotal: 1000,
  shippingFee: 50,
  currency: 'INR',
};

function buildApp(options: { rateLimit?: RateLimitHook } = {}): {
  app: Express;
  service: VoucherService;
} {
  const service = createVoucherService({
    repository: createMemoryVoucherRepository(),
    config: { enabled: true, maxBulkGenerate: 20 },
    clock: () => NOW,
  });

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/vouchers',
    createVoucherRouter({
      service,
      getUser: (req) => {
        const userId = req.header('x-user-id');
        if (!userId) return null;
        return { userId, isAdmin: req.header('x-admin') === 'true' };
      },
      rateLimit: options.rateLimit,
    }),
  );
  return { app, service };
}

async function withServer(app: Express, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}/api/v1/vouchers`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { 'content-type': 'application/json', 'x-user-id': 'admin-1', 'x-admin': 'true', ...extra };
}

function customerHeaders(userId = 'user-1'): Record<string, string> {
  return { 'content-type': 'application/json', 'x-user-id': userId };
}

describe('express adapter', () => {
  it('rejects unauthenticated and non-admin callers', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      const anonymous = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: 'SAVE10', cart }),
      });
      expect(anonymous.status).toBe(401);
      expect((await anonymous.json()).error.code).toBe('UNAUTHORIZED');

      const notAdmin = await fetch(`${baseUrl}/admin`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify(validVoucher),
      });
      expect(notAdmin.status).toBe(403);
      expect((await notAdmin.json()).error.code).toBe('FORBIDDEN');
    });
  });

  it('runs the full admin lifecycle', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      const created = await fetch(`${baseUrl}/admin`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(validVoucher),
      });
      expect(created.status).toBe(201);
      const { voucher } = await created.json();
      expect(voucher.code).toBe('SAVE10');

      const listed = await fetch(`${baseUrl}/admin?search=save&page=1&pageSize=10`, {
        headers: headers(),
      });
      expect(listed.status).toBe(200);
      const page = await listed.json();
      expect(page.total).toBe(1);
      expect(page.items[0].id).toBe(voucher.id);

      const detail = await fetch(`${baseUrl}/admin/${voucher.id}`, { headers: headers() });
      expect(detail.status).toBe(200);
      expect((await detail.json()).stats.total).toBe(0);

      const patched = await fetch(`${baseUrl}/admin/${voucher.id}`, {
        method: 'PATCH',
        headers: headers(),
        body: JSON.stringify({ name: 'Renamed' }),
      });
      expect(patched.status).toBe(200);
      expect((await patched.json()).voucher.name).toBe('Renamed');

      const paused = await fetch(`${baseUrl}/admin/${voucher.id}/pause`, {
        method: 'POST',
        headers: headers(),
      });
      expect((await paused.json()).voucher.status).toBe('PAUSED');

      const activated = await fetch(`${baseUrl}/admin/${voucher.id}/activate`, {
        method: 'POST',
        headers: headers(),
      });
      expect((await activated.json()).voucher.status).toBe('ACTIVE');

      const redemptions = await fetch(`${baseUrl}/admin/${voucher.id}/redemptions`, {
        headers: headers(),
      });
      expect(redemptions.status).toBe(200);
      expect((await redemptions.json()).total).toBe(0);

      const removed = await fetch(`${baseUrl}/admin/${voucher.id}`, {
        method: 'DELETE',
        headers: headers(),
      });
      expect(removed.status).toBe(204);

      const gone = await fetch(`${baseUrl}/admin/${voucher.id}`, { headers: headers() });
      expect(gone.status).toBe(404);
      expect((await gone.json()).error.code).toBe('NOT_FOUND');
    });
  });

  it('validates, redeems idempotently and releases', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      await fetch(`${baseUrl}/admin`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ ...validVoucher, usageLimitTotal: 1 }),
      });

      const missing = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify({ code: 'NOPE', cart }),
      });
      expect(missing.status).toBe(200);
      expect((await missing.json()).reason).toBe('NOT_FOUND');

      const validated = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify({ code: 'save10', cart }),
      });
      expect(validated.status).toBe(200);
      expect(await validated.json()).toMatchObject({
        valid: true,
        discountAmount: 100,
        finalTotal: 950,
        reason: null,
      });

      const validOnly = await fetch(`${baseUrl}/available?cart=${encodeURIComponent(JSON.stringify(cart))}`, {
        headers: customerHeaders(),
      });
      expect(validOnly.status).toBe(200);
      expect((await validOnly.json()).vouchers).toHaveLength(1);

      const redeemBody = JSON.stringify({ code: 'SAVE10', orderId: 'order-1', cart });
      const redeemed = await fetch(`${baseUrl}/redeem`, {
        method: 'POST',
        headers: customerHeaders(),
        body: redeemBody,
      });
      expect(redeemed.status).toBe(201);
      const first = await redeemed.json();
      expect(first.redemption.status).toBe('REDEEMED');

      const repeated = await fetch(`${baseUrl}/redeem`, {
        method: 'POST',
        headers: customerHeaders(),
        body: redeemBody,
      });
      expect(repeated.status).toBe(201);
      expect((await repeated.json()).redemption.id).toBe(first.redemption.id);

      const blocked = await fetch(`${baseUrl}/redeem`, {
        method: 'POST',
        headers: customerHeaders('user-2'),
        body: JSON.stringify({ code: 'SAVE10', orderId: 'order-2', cart }),
      });
      expect(blocked.status).toBe(409);
      expect((await blocked.json()).error.code).toBe('USAGE_LIMIT_REACHED');

      const released = await fetch(`${baseUrl}/release`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify({ orderId: 'order-1' }),
      });
      expect(released.status).toBe(200);
      expect((await released.json()).released).toBe(true);

      const retried = await fetch(`${baseUrl}/redeem`, {
        method: 'POST',
        headers: customerHeaders('user-2'),
        body: JSON.stringify({ code: 'SAVE10', orderId: 'order-2', cart }),
      });
      expect(retried.status).toBe(201);
    });
  });

  it('reports MIN_ORDER_NOT_MET with the missing amount', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      await fetch(`${baseUrl}/admin`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ ...validVoucher, minOrderAmount: 2000 }),
      });

      const response = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify({ code: 'SAVE10', cart }),
      });
      const body = await response.json();
      expect(body.valid).toBe(false);
      expect(body.reason).toBe('MIN_ORDER_NOT_MET');
      expect(body.minOrderGap).toBe(950);
    });
  });

  it('returns one consistent error shape for bad input', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/admin`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ name: '', type: 'PERCENTAGE', value: 0 }),
      });
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(body.error.details)).toBe(true);
    });
  });

  it('runs the rate limit hook before validation', async () => {
    const { app } = buildApp({
      rateLimit: () => {
        throw new VoucherError('RATE_LIMITED', 'Too many requests.', 429);
      },
    });
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: customerHeaders(),
        body: JSON.stringify({ code: 'SAVE10', cart }),
      });
      expect(response.status).toBe(429);
      expect((await response.json()).error.code).toBe('RATE_LIMITED');
    });
  });

  it('bulk generates vouchers', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/admin/bulk-generate`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          ...validVoucher,
          code: undefined,
          count: 3,
          prefix: 'BULK-',
          campaign: 'blue_light_card',
        }),
      });
      expect(response.status).toBe(201);
      const { vouchers } = await response.json();
      expect(vouchers).toHaveLength(3);
      expect(vouchers.every((voucher: { code: string }) => voucher.code.startsWith('BULK-'))).toBe(
        true,
      );
      expect(
        vouchers.every(
          (voucher: { campaign: string; usageLimitTotal: number }) =>
            voucher.campaign === 'BLUE_LIGHT_CARD' && voucher.usageLimitTotal === 1,
        ),
      ).toBe(true);
    });
  });

  it('imports a campaign, reports it and exports both CSVs', async () => {
    const { app } = buildApp();
    await withServer(app, async (baseUrl) => {
      const imported = await fetch(`${baseUrl}/admin/campaigns/BLUE_LIGHT_CARD/import`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          codes: ['blc-u-1', 'BLC-U-1', 'bad code!', 'BLC-U-2'],
          template: {
            name: 'Blue Light Card member code',
            type: 'PERCENTAGE',
            value: 10,
            maxDiscountAmount: 5000,
            currency: 'GBP',
            status: 'ACTIVE',
            startsAt: '2026-01-01T00:00:00.000Z',
            usageLimitPerUser: 1,
          },
        }),
      });
      expect(imported.status).toBe(201);
      const result = await imported.json();
      expect(result.created.map((voucher: { code: string }) => voucher.code)).toEqual([
        'BLC-U-1',
        'BLC-U-2',
      ]);
      expect(result.duplicates).toEqual(['BLC-U-1']);
      expect(result.invalid).toHaveLength(1);
      expect(
        result.created.every(
          (voucher: { campaign: string; usageLimitTotal: number }) =>
            voucher.campaign === 'BLUE_LIGHT_CARD' && voucher.usageLimitTotal === 1,
        ),
      ).toBe(true);

      const campaigns = await fetch(`${baseUrl}/admin/campaigns`, { headers: headers() });
      expect(campaigns.status).toBe(200);
      const { campaigns: list } = await campaigns.json();
      expect(list[0]).toMatchObject({
        campaign: 'BLUE_LIGHT_CARD',
        totalCodes: 2,
        unusedCodes: 2,
        activeCodes: 2,
        redeemed: 0,
        released: 0,
        totalDiscountAmount: 0,
      });

      const gbpCart = {
        items: [{ productId: 'p1', quantity: 1, unitPrice: 2000 }],
        shippingFee: 0,
        currency: 'GBP',
      };
      const validated = await fetch(`${baseUrl}/validate`, {
        method: 'POST',
        headers: customerHeaders('member-1'),
        body: JSON.stringify({ code: 'blc-u-1', cart: gbpCart }),
      });
      const validation = await validated.json();
      expect(validation.valid).toBe(true);
      expect(validation.discountAmount).toBe(200);

      const redeemed = await fetch(`${baseUrl}/redeem`, {
        method: 'POST',
        headers: customerHeaders('=member'),
        body: JSON.stringify({ code: 'BLC-U-1', orderId: '=1+1', cart: gbpCart }),
      });
      expect(redeemed.status).toBe(201);

      const codesCsv = await fetch(`${baseUrl}/admin/campaigns/BLUE_LIGHT_CARD/codes.csv`, {
        headers: headers(),
      });
      expect(codesCsv.status).toBe(200);
      expect(codesCsv.headers.get('content-type')).toContain('text/csv');
      expect(codesCsv.headers.get('content-disposition')).toContain('attachment');
      const codesBody = await codesCsv.text();
      expect(codesBody.split('\r\n')[0]).toBe(
        'code,status,usageLimitTotal,usageLimitPerUser,expiresAt,redemptions',
      );
      expect(codesBody).toContain('BLC-U-1');
      expect(codesBody).toContain('BLC-U-2');

      const redemptionsCsv = await fetch(
        `${baseUrl}/admin/campaigns/BLUE_LIGHT_CARD/redemptions.csv`,
        { headers: headers() },
      );
      expect(redemptionsCsv.status).toBe(200);
      expect(redemptionsCsv.headers.get('content-type')).toContain('text/csv');
      expect(redemptionsCsv.headers.get('content-disposition')).toContain('attachment');
      const redemptionsBody = await redemptionsCsv.text();
      expect(redemptionsBody.split('\r\n')[0]).toBe(
        'code,orderId,userId,discountAmount,currency,status,createdAt,releasedAt',
      );
      expect(redemptionsBody).toContain("'=1+1");
      expect(redemptionsBody).toContain("'=member");
      expect(redemptionsBody).toContain('BLC-U-1');
    });
  });
});
