import { Pool } from 'pg';
import {
  createPostgresVoucherRepository,
  createVoucherService,
  migrateVoucherSchema,
  type AuthActor,
  type CreateVoucherInput,
} from 'voucher-module';
import { config } from './config';

const admin: AuthActor = { userId: 'seed-script', isAdmin: true };

/** A year from the moment the seed runs, so the demo offer stays valid. */
const oneYearFromNow = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

export const BLUE_LIGHT_CARD = 'BLUE_LIGHT_CARD';

/** Codes supplied for individual Blue Light Card members (single use each). */
export const blcUniqueCodes = [
  'BLC-U-0001',
  'BLC-U-0002',
  'BLC-U-0003',
  'BLC-U-0004',
  'BLC-U-0005',
];

/** Demo vouchers. Codes and rules match what the README and frontend describe. */
export const seedVouchers: CreateVoucherInput[] = [
  {
    code: 'WELCOME10',
    name: '10% off your order',
    description: 'Works on everything, no minimum spend.',
    type: 'PERCENTAGE',
    value: 10,
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'EXPIRED20',
    name: '20% off (expired)',
    description: 'Kept to demonstrate the expired message.',
    type: 'PERCENTAGE',
    value: 20,
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    expiresAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'SAVE200',
    name: '₹200 off orders over ₹1,500',
    description: 'Fixed discount with a minimum order amount.',
    type: 'FIXED_AMOUNT',
    value: 20000,
    minOrderAmount: 150000,
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'ONCEPERUSER',
    name: '15% off, once per customer',
    description: 'Per-user limit of one redemption.',
    type: 'PERCENTAGE',
    value: 15,
    usageLimitPerUser: 1,
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'FIRST50',
    name: '₹50 off your first order',
    description: 'Only for shoppers with no previous orders.',
    type: 'FIXED_AMOUNT',
    value: 5000,
    eligibility: { firstOrderOnly: true },
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'FREESHIP',
    name: 'Free shipping',
    description: 'Ships free on orders over ₹500.',
    type: 'FREE_SHIPPING',
    value: 0,
    minOrderAmount: 50000,
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    code: 'ELECTRONICS5',
    name: '5% off electronics',
    description: 'Only applies to the electronics category, capped at ₹500.',
    type: 'PERCENTAGE',
    value: 5,
    minOrderAmount: 100000,
    maxDiscountAmount: 50000,
    eligibility: { categoryIds: ['electronics'] },
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    createdBy: 'seed-script',
  },
  {
    // Shared Blue Light Card offer: one code, every verified member may use it
    // once. Blue Light Card does the cardholder verification; this shop only
    // honours the code.
    code: 'BLC10',
    campaign: BLUE_LIGHT_CARD,
    name: 'Blue Light Card: 10% off',
    description: '10% off, capped at £50, once per member. GBP amounts are in pence.',
    type: 'PERCENTAGE',
    value: 10,
    maxDiscountAmount: 5000,
    usageLimitPerUser: 1,
    currency: 'GBP',
    status: 'ACTIVE',
    startsAt: '2025-01-01T00:00:00.000Z',
    expiresAt: oneYearFromNow,
    createdBy: 'seed-script',
  },
];

export interface SeedResult {
  created: string[];
  skipped: string[];
  imported: string[];
  duplicates: string[];
  invalid: Array<{ code: string; reason: string }>;
}

export async function seed(pool: Pool): Promise<SeedResult> {
  const repository = createPostgresVoucherRepository(pool);
  const service = createVoucherService({
    repository,
    config: { enabled: true, maxBulkGenerate: 10 },
  });

  const created: string[] = [];
  const skipped: string[] = [];

  for (const voucher of seedVouchers) {
    const existing = await repository.findByCode(voucher.code ?? '');
    if (existing) {
      skipped.push(existing.code);
      continue;
    }
    const saved = await service.create(voucher, admin);
    created.push(saved.code);
  }

  // Unique member codes go through the same import path admins use, so the
  // seed proves that path and is safe to run repeatedly.
  const imported = await service.importCodes(
    BLUE_LIGHT_CARD,
    {
      codes: blcUniqueCodes,
      template: {
        name: 'Blue Light Card member code',
        description: 'Single-use code for one Blue Light Card member.',
        type: 'PERCENTAGE',
        value: 10,
        maxDiscountAmount: 5000,
        usageLimitTotal: 1,
        usageLimitPerUser: 1,
        currency: 'GBP',
        status: 'ACTIVE',
        startsAt: '2025-01-01T00:00:00.000Z',
        expiresAt: oneYearFromNow,
      },
    },
    admin,
  );

  return {
    created,
    skipped,
    imported: imported.created.map((voucher) => voucher.code),
    duplicates: imported.duplicates,
    invalid: imported.invalid,
  };
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: config.databaseUrl });
  try {
    await migrateVoucherSchema(pool);
    const result = await seed(pool);
    console.log(`seeded: ${result.created.length > 0 ? result.created.join(', ') : 'nothing new'}`);
    if (result.skipped.length > 0) {
      console.log(`already present: ${result.skipped.join(', ')}`);
    }
    console.log(
      `imported: ${result.imported.length > 0 ? result.imported.join(', ') : 'nothing new'}`,
    );
    if (result.duplicates.length > 0) {
      console.log(`already present (import): ${result.duplicates.join(', ')}`);
    }
    if (result.invalid.length > 0) {
      console.log(
        `rejected: ${result.invalid.map((issue) => `${issue.code} (${issue.reason})`).join(', ')}`,
      );
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('seed failed', error);
    process.exit(1);
  });
}
