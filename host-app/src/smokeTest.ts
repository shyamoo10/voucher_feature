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

function cart(
  totalMinor: number,
  categoryIds: string[] = ['electronics'],
  currency = 'INR',
) {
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
    currency,
  };
}

interface TextResponse {
  status: number;
  contentType: string;
  disposition: string;
  body: string;
}

async function callText(
  path: string,
  options: { admin?: boolean; userId?: string } = {},
): Promise<TextResponse> {
  const headers: Record<string, string> = { 'x-demo-user': options.userId ?? 'smoke-user-1' };
  if (options.admin) headers['x-demo-admin'] = 'true';

  const response = await fetch(`${API}${path}`, { headers });
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    disposition: response.headers.get('content-disposition') ?? '',
    body: await response.text(),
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

  // --- Blue Light Card / campaign tools ------------------------------------

  const gbpSmall = await call('/validate', {
    method: 'POST',
    body: { code: 'BLC10', cart: cart(2000, ['electronics'], 'GBP') },
  });
  check(gbpSmall.status === 200 && gbpSmall.body.valid === true, 'GBP voucher validates');
  check(gbpSmall.body.discountAmount === 200, 'GBP 10% of 2000 pence is 200 pence');

  const gbpLarge = await call('/validate', {
    method: 'POST',
    body: { code: 'BLC10', cart: cart(90000, ['electronics'], 'GBP') },
  });
  check(
    gbpLarge.body.discountAmount === 5000,
    'GBP 10% code is capped at 5000 pence',
  );

  const campaign = `SMOKE_${uniqueSuffix}`;
  const importCodeA = `SMOKE-${uniqueSuffix}-A`;
  const importCodeB = `SMOKE-${uniqueSuffix}-B`;
  const imported = await call(`/admin/campaigns/${campaign}/import`, {
    method: 'POST',
    admin: true,
    body: {
      codes: [importCodeA, importCodeB, importCodeA.toLowerCase(), 'bad code!'],
      template: {
        name: 'Smoke campaign code',
        type: 'PERCENTAGE',
        value: 10,
        maxDiscountAmount: 5000,
        currency: 'GBP',
        status: 'ACTIVE',
        startsAt: '2025-01-01T00:00:00.000Z',
      },
    },
  });
  check(imported.status === 201, 'campaign import returns 201');
  const importResult = imported.body as {
    created?: Array<{ code: string; campaign: string; usageLimitTotal: number }>;
    duplicates?: string[];
    invalid?: Array<{ code: string }>;
  };
  check(importResult.created?.length === 2, 'campaign import creates the two valid codes');
  check(
    importResult.created?.every(
      (voucher) => voucher.campaign === campaign && voucher.usageLimitTotal === 1,
    ) === true,
    'imported codes carry the campaign and default to single use',
  );
  check(importResult.duplicates?.length === 1, 'campaign import reports the duplicate code');
  check(importResult.invalid?.length === 1, 'campaign import reports the invalid code');

  const campaigns = await call('/admin/campaigns', { admin: true });
  const campaignRows = (campaigns.body as {
    campaigns?: Array<{
      campaign: string;
      totalCodes: number;
      unusedCodes: number;
      activeCodes: number;
      redeemed: number;
      released: number;
      totalDiscountAmount: number;
    }>;
  }).campaigns;
  check(campaigns.status === 200, 'campaign list returns 200');
  const smokeCampaign = campaignRows?.find((row) => row.campaign === campaign);
  check(smokeCampaign?.totalCodes === 2, 'campaign list counts the imported codes');
  check(smokeCampaign?.unusedCodes === 2, 'campaign list counts unused codes');
  check(smokeCampaign?.activeCodes === 2, 'campaign list counts active codes');
  check(
    smokeCampaign?.redeemed === 0 &&
      smokeCampaign?.released === 0 &&
      smokeCampaign?.totalDiscountAmount === 0,
    'campaign list reports no redemptions yet',
  );

  const codesCsv = await callText(`/admin/campaigns/${campaign}/codes.csv`, { admin: true });
  check(codesCsv.status === 200, 'campaign codes CSV returns 200');
  check(codesCsv.contentType.includes('text/csv'), 'campaign codes CSV is text/csv');
  check(
    codesCsv.disposition.includes('attachment') && codesCsv.disposition.includes('.csv'),
    'campaign codes CSV is an attachment',
  );
  check(
    codesCsv.body.split('\r\n')[0] ===
      'code,status,usageLimitTotal,usageLimitPerUser,expiresAt,redemptions',
    'campaign codes CSV has the expected header',
  );
  check(
    codesCsv.body.includes(importCodeA) && codesCsv.body.includes(importCodeB),
    'campaign codes CSV lists both imported codes',
  );

  const redemptionsCsv = await callText(`/admin/campaigns/${campaign}/redemptions.csv`, {
    admin: true,
  });
  check(redemptionsCsv.status === 200, 'campaign redemptions CSV returns 200');
  check(redemptionsCsv.contentType.includes('text/csv'), 'campaign redemptions CSV is text/csv');
  check(
    redemptionsCsv.disposition.includes('attachment') &&
      redemptionsCsv.disposition.includes('.csv'),
    'campaign redemptions CSV is an attachment',
  );
  check(
    redemptionsCsv.body.split('\r\n')[0] ===
      'code,orderId,userId,discountAmount,currency,status,createdAt,releasedAt',
    'campaign redemptions CSV has the expected header',
  );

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
