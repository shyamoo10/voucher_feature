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
];

export async function seed(pool: Pool): Promise<{ created: string[]; skipped: string[] }> {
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

  return { created, skipped };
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
