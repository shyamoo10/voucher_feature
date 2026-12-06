import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { voucherModuleMigrations } from '../src/migrations';

function normalize(sql: string): string {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, '').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .replace(/\s+/g, ' ');
}

describe('migrations', () => {
  it('ships the same SQL in the .sql file and the TS export', () => {
    const filePath = join(__dirname, '..', 'src', 'migrations', '001_create_voucher_tables.sql');
    const fromFile = normalize(readFileSync(filePath, 'utf8'));
    const fromTs = normalize(voucherModuleMigrations[0]?.sql ?? '');
    expect(fromTs).toBe(fromFile);
  });

  it('only creates voucher_-prefixed tables', () => {
    const sql = voucherModuleMigrations.map((migration) => migration.sql).join('\n');
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/gi)].map(
      (match) => match[1],
    );
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) expect(table?.startsWith('voucher_')).toBe(true);
  });
});
