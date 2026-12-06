import { afterAll, beforeAll, describe, it } from 'vitest';
import { Pool } from 'pg';
import {
  createPostgresVoucherRepository,
  migrateVoucherSchema,
} from '../../src/adapters/db/postgres';
import { repositoryContractCases } from '../../src/testing';

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)('postgres repository — shared contract', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    await migrateVoucherSchema(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  for (const contractCase of repositoryContractCases) {
    it(contractCase.name, async () => {
      await pool.query('TRUNCATE voucher_redemptions, voucher_vouchers');
      await contractCase.run(() => createPostgresVoucherRepository(pool));
    });
  }
});
