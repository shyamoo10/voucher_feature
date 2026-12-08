import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { voucherModuleMigrations } from '../src/migrations';

function normalize(sql: string): string {
  return sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, '').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .replace(/\s+/g, ' ');
}

describe('migrations', () => {
  const migrationsDir = join(__dirname, '..', 'src', 'migrations');

  it('ships every migration as a matching .sql file and TS export', () => {
    const sqlFiles = readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .sort();
    expect(sqlFiles).toEqual(voucherModuleMigrations.map((migration) => `${migration.id}.sql`).sort());

    for (const migration of voucherModuleMigrations) {
      const filePath = join(migrationsDir, `${migration.id}.sql`);
      const fromFile = normalize(readFileSync(filePath, 'utf8'));
      expect(normalize(migration.sql), migration.id).toBe(fromFile);
    }
  });

  it('only touches voucher_-prefixed tables', () => {
    const sql = voucherModuleMigrations.map((migration) => migration.sql).join('\n');
    const tables = [
      ...[...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/gi)].map((match) => match[1]),
      ...[...sql.matchAll(/ALTER TABLE\s+(?:IF EXISTS\s+)?([a-z_]+)/gi)].map((match) => match[1]),
    ];
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) expect(table?.startsWith('voucher_')).toBe(true);
  });
});
