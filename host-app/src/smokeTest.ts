/**
 * End-to-end smoke test. Requires a running host-app with VOUCHER_ENABLED=true
 * and the seeded demo vouchers.
 *
 *   npm run smoke
 *
 * Exits with code 1 on the first failed check.
 */
const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const API = `${BASE_URL}/api/v1/vouchers`;

let checks = 0;
const failures: string[] = [];

function check(condition: unknown, message: string): void {
  checks += 1;
  if (condition) {
    console.log(`  ok ${checks} - ${message}`);
  } else {
    failures.push(message);
    console.error(`  FAIL ${checks} - ${message}`);
  }
}

interface ApiResponse {
  status: number;
  body: Record<string, unknown> & { error?: { code?: string } };
}

async function call(
  path: string,
  options: { method?: string; body?: unknown; admin?: boolean; userId?: string } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-demo-user': options.userId ?? 'smoke-user-1',
  };
  if (options.admin) headers['x-demo-admin'] = 'true';

  const response = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as ApiResponse['body']) : {},
  };
}

function cart(totalMinor: number, categoryIds: string[] = ['electronics']) {
  return {
    items: [
      {
        productId: 'smoke-product',
        categoryId: categoryIds[0],
        quantity: 1,
        unitPrice: totalMinor,
      },
    ],
    subtotal: totalMinor,
    shippingFee: 0,
    currency: 'INR',
  };
}

const uniqueSuffix = Date.now().toString(36).toUpperCase();
const limitedCode = `SMOKE-LIMIT-${uniqueSuffix}`;
const plainCode = `SMOKE-PLAIN-${uniqueSuffix}`;
const orderA = `smoke-order-a-${uniqueSuffix}`;
const orderB = `smoke-order-b-${uniqueSuffix}`;
const orderC = `smoke-order-c-${uniqueSuffix}`;

async function main(): Promise<void> {
  console.log(`smoke test against ${BASE_URL}`);

  const health = await fetch(`${BASE_URL}/health`).then((response) => response.json());
  check(health.status === 'ok', 'GET /health returns status ok');

  const valid = await call('/validate', {
    method: 'POST',
    body: { code: 'WELCOME10', cart: cart(100000) },
  });
  check(valid.status === 200 && valid.body.valid === true, 'valid voucher validates');
  check(valid.body.discountAmount === 10000, 'valid voucher discounts 10% (10000 paise)');

  const expired = await call('/validate', {
    method: 'POST',
    body: { code: 'EXPIRED20', cart: cart(100000) },
  });
  check(expired.body.reason === 'EXPIRED', 'expired voucher reports EXPIRED');

  const belowMinimum = await call('/validate', {
    method: 'POST',
    body: { code: 'SAVE200', cart: cart(100000) },
  });
  check(
    belowMinimum.body.reason === 'MIN_ORDER_NOT_MET',
    'below-minimum voucher reports MIN_ORDER_NOT_MET',
  );
  check(belowMinimum.body.minOrderGap === 50000, 'below-minimum reports the missing amount');
  check(
    belowMinimum.body.voucher &&
      typeof belowMinimum.body.voucher === 'object' &&
      'code' in belowMinimum.body.voucher,
    'below-minimum still returns the voucher summary',
  );

  const missing = await call('/validate', {
    method: 'POST',
    body: { code: 'NO-SUCH-CODE', cart: cart(100000) },
  });
  check(missing.status === 200 && missing.body.reason === 'NOT_FOUND', 'missing code reports NOT_FOUND');

  const created = await call('/admin', {
    method: 'POST',
    admin: true,
    body: {
      code: plainCode,
      name: 'Smoke test voucher',
      type: 'PERCENTAGE',
      value: 10,
      status: 'ACTIVE',
      startsAt: '2025-01-01T00:00:00.000Z',
    },
  });
  check(created.status === 201, 'admin can create a voucher');
  const plainVoucher = created.body.voucher as { id: string; code: string };
  check(plainVoucher?.code === plainCode, 'created voucher keeps its code');

  const paused = await call(`/admin/${plainVoucher.id}/pause`, { method: 'POST', admin: true });
  check(paused.body.voucher != null, 'admin can pause a voucher');
  const pausedValidation = await call('/validate', {
    method: 'POST',
    body: { code: plainCode, cart: cart(100000) },
  });
  check(pausedValidation.body.reason === 'PAUSED', 'paused voucher reports PAUSED');

  const activated = await call(`/admin/${plainVoucher.id}/activate`, {
    method: 'POST',
    admin: true,
  });
  check(activated.body.voucher != null, 'admin can activate a voucher');
  const activeValidation = await call('/validate', {
    method: 'POST',
    body: { code: plainCode, cart: cart(100000) },
  });
  check(activeValidation.body.valid === true, 'activated voucher validates again');

  const redeemed = await call('/redeem', {
    method: 'POST',
    body: { code: plainCode, orderId: orderA, cart: cart(100000) },
  });
  check(redeemed.status === 201, 'redeem succeeds');
  const firstRedemption = redeemed.body.redemption as { id: string; status: string };
  check(firstRedemption?.status === 'REDEEMED', 'redemption status is REDEEMED');

  const repeated = await call('/redeem', {
    method: 'POST',
    body: { code: plainCode, orderId: orderA, cart: cart(100000) },
  });
  check(repeated.status === 201, 'repeating redeem for the same order succeeds');
  const repeatedRedemption = repeated.body.redemption as { id: string };
  check(
    repeatedRedemption?.id === firstRedemption?.id,
    'repeat redeem returns the same redemption (no double count)',
  );

  const detail = await call(`/admin/${plainVoucher.id}`, { admin: true });
  check(
    (detail.body.stats as { total?: number } | undefined)?.total === 1,
    'usage count is still 1 after the repeat call',
  );

  const limited = await call('/admin', {
    method: 'POST',
    admin: true,
    body: {
      code: limitedCode,
      name: 'Smoke limit voucher',
      type: 'FIXED_AMOUNT',
      value: 500,
      status: 'ACTIVE',
      startsAt: '2025-01-01T00:00:00.000Z',
      usageLimitTotal: 1,
    },
  });
  check(limited.status === 201, 'admin can create a limited voucher');
  const limitedVoucher = limited.body.voucher as { id: string };

  const limitFirst = await call('/redeem', {
    method: 'POST',
    body: { code: limitedCode, orderId: orderB, cart: cart(100000) },
  });
  check(limitFirst.status === 201, 'first redemption of the limited voucher succeeds');

  const limitSecond = await call('/redeem', {
    method: 'POST',
    body: { code: limitedCode, orderId: orderC, cart: cart(100000) },
  });
  check(limitSecond.status === 409, 'second redemption of a limit-1 voucher is rejected');
  check(
    limitSecond.body.error?.code === 'USAGE_LIMIT_REACHED',
    'limit rejection uses USAGE_LIMIT_REACHED',
  );

  const released = await call('/release', {
    method: 'POST',
    body: { orderId: orderB },
  });
  check(released.body.released === true, 'release frees the redemption');

  const afterRelease = await call('/redeem', {
    method: 'POST',
    body: { code: limitedCode, orderId: orderC, cart: cart(100000) },
  });
  check(afterRelease.status === 201, 'voucher is usable again after release');

  const releasedAgain = await call('/release', { method: 'POST', body: { orderId: orderB } });
  check(releasedAgain.body.alreadyReleased === true, 'releasing twice is idempotent');

  for (const voucher of [plainVoucher, limitedVoucher]) {
    const removed = await call(`/admin/${voucher.id}`, { method: 'DELETE', admin: true });
    check(removed.status === 204, `admin can delete voucher ${voucher.id}`);
    const gone = await call(`/admin/${voucher.id}`, { admin: true });
    check(gone.status === 404, 'deleted voucher is no longer readable');
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed:`);
    for (const failure of failures) console.error(` - ${failure}`);
    process.exit(1);
  }
  console.log(`\nAll ${checks} checks passed.`);
}

main().catch((error) => {
  console.error('smoke test crashed:', error);
  process.exit(1);
});
