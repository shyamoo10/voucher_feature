import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { VoucherError } from '../../core/errors';
import type {
  ClaimInput,
  ClaimResult,
  Paginated,
  ReleaseOutcome,
  VoucherListFilter,
  VoucherRepository,
  VoucherUpdate,
} from '../../core/ports';
import type {
  CampaignCodeRow,
  CampaignRedemptionRow,
  CampaignSummary,
  Redemption,
  RedemptionStats,
  UsageCounts,
  Voucher,
  VoucherEligibility,
} from '../../core/types';
import { VOUCHER_MIGRATIONS_TABLE, voucherModuleMigrations } from '../../migrations';

interface VoucherRow extends QueryResultRow {
  id: string;
  code: string;
  campaign: string | null;
  name: string;
  description: string | null;
  type: Voucher['type'];
  value: number;
  max_discount_amount: number | null;
  min_order_amount: number;
  starts_at: Date;
  expires_at: Date | null;
  status: Voucher['status'];
  usage_limit_total: number | null;
  usage_limit_per_user: number | null;
  eligibility: VoucherEligibility | string;
  stackable: boolean;
  currency: string;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  total_count?: string;
}

interface RedemptionRow extends QueryResultRow {
  id: string;
  voucher_id: string;
  order_id: string;
  user_id: string;
  discount_amount: number;
  currency: string;
  status: Redemption['status'];
  created_at: Date;
  updated_at: Date;
  released_at: Date | null;
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

const EMPTY_ELIGIBILITY: VoucherEligibility = {
  productIds: [],
  categoryIds: [],
  excludedProductIds: [],
  firstOrderOnly: false,
  allowedUserIds: [],
};

function parseEligibility(value: VoucherRow['eligibility']): VoucherEligibility {
  const raw = typeof value === 'string' ? (JSON.parse(value) as Partial<VoucherEligibility>) : value;
  return { ...EMPTY_ELIGIBILITY, ...raw };
}

export function rowToVoucher(row: VoucherRow): Voucher {
  return {
    id: row.id,
    code: row.code,
    campaign: row.campaign,
    name: row.name,
    description: row.description,
    type: row.type,
    value: Number(row.value),
    maxDiscountAmount: row.max_discount_amount === null ? null : Number(row.max_discount_amount),
    minOrderAmount: Number(row.min_order_amount),
    startsAt: toIso(row.starts_at) as string,
    expiresAt: toIso(row.expires_at),
    status: row.status,
    usageLimitTotal: row.usage_limit_total === null ? null : Number(row.usage_limit_total),
    usageLimitPerUser:
      row.usage_limit_per_user === null ? null : Number(row.usage_limit_per_user),
    eligibility: parseEligibility(row.eligibility),
    stackable: row.stackable,
    currency: row.currency,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at) as string,
    updatedAt: toIso(row.updated_at) as string,
    deletedAt: toIso(row.deleted_at),
  };
}

export function rowToRedemption(row: RedemptionRow): Redemption {
  return {
    id: row.id,
    voucherId: row.voucher_id,
    orderId: row.order_id,
    userId: row.user_id,
    discountAmount: Number(row.discount_amount),
    currency: row.currency,
    status: row.status,
    createdAt: toIso(row.created_at) as string,
    updatedAt: toIso(row.updated_at) as string,
    releasedAt: toIso(row.released_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === '23505'
  );
}

const COLUMN_BY_FIELD: Record<keyof VoucherUpdate, string> = {
  code: 'code',
  name: 'name',
  description: 'description',
  type: 'type',
  value: 'value',
  maxDiscountAmount: 'max_discount_amount',
  minOrderAmount: 'min_order_amount',
  startsAt: 'starts_at',
  expiresAt: 'expires_at',
  status: 'status',
  usageLimitTotal: 'usage_limit_total',
  usageLimitPerUser: 'usage_limit_per_user',
  eligibility: 'eligibility',
  stackable: 'stackable',
  currency: 'currency',
  campaign: 'campaign',
};

/**
 * Applies the module migrations. Safe to call on every boot: migrations are
 * recorded in `voucher_schema_migrations` and run under an advisory lock.
 */
export async function migrateVoucherSchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [721174001]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${VOUCHER_MIGRATIONS_TABLE} (
         id text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    for (const migration of voucherModuleMigrations) {
      const applied = await client.query(
        `SELECT 1 FROM ${VOUCHER_MIGRATIONS_TABLE} WHERE id = $1`,
        [migration.id],
      );
      if ((applied.rowCount ?? 0) > 0) continue;
      await client.query(migration.sql);
      await client.query(`INSERT INTO ${VOUCHER_MIGRATIONS_TABLE} (id) VALUES ($1)`, [
        migration.id,
      ]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function buildWhere(filter: VoucherListFilter): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (!filter.includeDeleted) clauses.push('deleted_at IS NULL');
  if (filter.status) {
    params.push(filter.status);
    clauses.push(`status = $${params.length}`);
  }
  if (filter.type) {
    params.push(filter.type);
    clauses.push(`type = $${params.length}`);
  }
  if (filter.search) {
    params.push(`%${filter.search}%`);
    clauses.push(`(code ILIKE $${params.length} OR name ILIKE $${params.length})`);
  }
  if (filter.campaign) {
    params.push(filter.campaign.trim().toUpperCase());
    clauses.push(`campaign = $${params.length}`);
  }

  return {
    where: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export function createPostgresVoucherRepository(pool: Pool): VoucherRepository {
  interface LockedLimits {
    usageLimitTotal: number | null;
    usageLimitPerUser: number | null;
  }

  async function lockVoucher(
    client: PoolClient,
    voucherId: string,
  ): Promise<LockedLimits | null> {
    const result = await client.query<{
      usage_limit_total: number | null;
      usage_limit_per_user: number | null;
    }>(
      `SELECT usage_limit_total, usage_limit_per_user
         FROM voucher_vouchers
        WHERE id = $1
        FOR UPDATE`,
      [voucherId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      usageLimitTotal:
        row.usage_limit_total === null ? null : Number(row.usage_limit_total),
      usageLimitPerUser:
        row.usage_limit_per_user === null ? null : Number(row.usage_limit_per_user),
    };
  }

  async function countUsage(
    client: PoolClient,
    voucherId: string,
    userId: string,
  ): Promise<UsageCounts> {
    const result = await client.query<{ total: number; by_user: number }>(
      `SELECT
         COUNT(*) FILTER (WHERE status IN ('RESERVED', 'REDEEMED'))::int AS total,
         COUNT(*) FILTER (WHERE status IN ('RESERVED', 'REDEEMED') AND user_id = $2)::int AS by_user
       FROM voucher_redemptions
       WHERE voucher_id = $1`,
      [voucherId, userId],
    );
    const row = result.rows[0];
    return { total: row?.total ?? 0, byUser: row?.by_user ?? 0 };
  }

  async function findRedemption(
    client: PoolClient,
    orderId: string,
  ): Promise<Redemption | null> {
    const result = await client.query<RedemptionRow>(
      'SELECT * FROM voucher_redemptions WHERE order_id = $1',
      [orderId],
    );
    const row = result.rows[0];
    return row ? rowToRedemption(row) : null;
  }

  return {
    async create(voucher: Voucher): Promise<Voucher> {
      try {
        const result = await pool.query<VoucherRow>(
          `INSERT INTO voucher_vouchers (
             id, code, name, description, type, value, max_discount_amount,
             min_order_amount, starts_at, expires_at, status, usage_limit_total,
             usage_limit_per_user, eligibility, stackable, currency, created_by,
             created_at, updated_at, campaign
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14::jsonb, $15, $16, $17, $18, $19, $20
           ) RETURNING *`,
          [
            voucher.id,
            voucher.code.toUpperCase(),
            voucher.name,
            voucher.description,
            voucher.type,
            voucher.value,
            voucher.maxDiscountAmount,
            voucher.minOrderAmount,
            voucher.startsAt,
            voucher.expiresAt,
            voucher.status,
            voucher.usageLimitTotal,
            voucher.usageLimitPerUser,
            JSON.stringify(voucher.eligibility),
            voucher.stackable,
            voucher.currency,
            voucher.createdBy,
            voucher.createdAt,
            voucher.updatedAt,
            voucher.campaign,
          ],
        );
        return rowToVoucher(result.rows[0] as VoucherRow);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new VoucherError('CODE_TAKEN', 'That voucher code is already in use.', 409, {
            code: voucher.code,
          });
        }
        throw error;
      }
    },

    async update(id: string, patch: VoucherUpdate, now: Date): Promise<Voucher | null> {
      const sets: string[] = [];
      const values: unknown[] = [];

      for (const field of Object.keys(COLUMN_BY_FIELD) as Array<keyof VoucherUpdate>) {
        const value = patch[field];
        if (value === undefined) continue;
        values.push(
          field === 'eligibility'
            ? JSON.stringify(value)
            : field === 'code'
              ? String(value).toUpperCase()
              : value,
        );
        sets.push(`${COLUMN_BY_FIELD[field]} = $${values.length}`);
      }

      if (sets.length === 0) {
        const unchanged = await pool.query<VoucherRow>(
          'SELECT * FROM voucher_vouchers WHERE id = $1 AND deleted_at IS NULL',
          [id],
        );
        return unchanged.rows[0] ? rowToVoucher(unchanged.rows[0]) : null;
      }

      const updatedAtIndex = values.push(now);
      const idIndex = values.push(id);

      try {
        const result = await pool.query<VoucherRow>(
          `UPDATE voucher_vouchers
             SET ${sets.join(', ')}, updated_at = $${updatedAtIndex}
           WHERE id = $${idIndex} AND deleted_at IS NULL
           RETURNING *`,
          values,
        );
        const row = result.rows[0];
        return row ? rowToVoucher(row) : null;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new VoucherError('CODE_TAKEN', 'That voucher code is already in use.', 409);
        }
        throw error;
      }
    },

    async findById(id: string): Promise<Voucher | null> {
      const result = await pool.query<VoucherRow>(
        'SELECT * FROM voucher_vouchers WHERE id = $1',
        [id],
      );
      const row = result.rows[0];
      return row ? rowToVoucher(row) : null;
    },

    async findByCode(code: string): Promise<Voucher | null> {
      const result = await pool.query<VoucherRow>(
        'SELECT * FROM voucher_vouchers WHERE upper(code) = upper($1) AND deleted_at IS NULL',
        [code],
      );
      const row = result.rows[0];
      return row ? rowToVoucher(row) : null;
    },

    async list(filter: VoucherListFilter): Promise<Paginated<Voucher>> {
      const { where, params } = buildWhere(filter);
      const offset = (filter.page - 1) * filter.pageSize;

      const totalResult = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM voucher_vouchers ${where}`,
        params,
      );

      const rows = await pool.query<VoucherRow>(
        `SELECT * FROM voucher_vouchers ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, filter.pageSize, offset],
      );

      return {
        items: rows.rows.map(rowToVoucher),
        total: Number(totalResult.rows[0]?.count ?? 0),
        page: filter.page,
        pageSize: filter.pageSize,
      };
    },

    async softDelete(id: string, now: Date): Promise<boolean> {
      const result = await pool.query(
        `UPDATE voucher_vouchers
           SET deleted_at = $2, updated_at = $2
         WHERE id = $1 AND deleted_at IS NULL`,
        [id, now],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async usageCounts(voucherId: string, userId: string): Promise<UsageCounts> {
      const client = await pool.connect();
      try {
        return await countUsage(client, voucherId, userId);
      } finally {
        client.release();
      }
    },

    async claim(input: ClaimInput): Promise<ClaimResult> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const limits = await lockVoucher(client, input.voucherId);
        if (!limits) {
          await client.query('ROLLBACK');
          throw new VoucherError('NOT_FOUND', 'Voucher not found.', 404);
        }

        const existing = await findRedemption(client, input.orderId);
        if (existing && existing.status !== 'RELEASED') {
          await client.query('ROLLBACK');
          if (existing.voucherId !== input.voucherId) {
            return Promise.reject(
              new VoucherError(
                'NOT_ELIGIBLE',
                'This order already has a different voucher applied.',
                409,
              ),
            );
          }
          return { outcome: 'ALREADY_CLAIMED', redemption: existing };
        }

        const usage = await countUsage(client, input.voucherId, input.userId);
        if (limits.usageLimitTotal !== null && usage.total >= limits.usageLimitTotal) {
          await client.query('ROLLBACK');
          return { outcome: 'TOTAL_LIMIT_REACHED' };
        }
        if (limits.usageLimitPerUser !== null && usage.byUser >= limits.usageLimitPerUser) {
          await client.query('ROLLBACK');
          return { outcome: 'USER_LIMIT_REACHED' };
        }

        let redemption: Redemption;
        if (existing) {
          const reactivated = await client.query<RedemptionRow>(
            // A re-activated row keeps its id but must describe the claim that
            // now holds the order, so the voucher, user and currency move too.
            `UPDATE voucher_redemptions
               SET voucher_id = $2, user_id = $3, status = $4,
                   discount_amount = $5, currency = $6,
                   released_at = NULL, updated_at = $7
             WHERE order_id = $1
             RETURNING *`,
            [
              input.orderId,
              input.voucherId,
              input.userId,
              input.status,
              input.discountAmount,
              input.currency,
              input.now,
            ],
          );
          redemption = rowToRedemption(reactivated.rows[0] as RedemptionRow);
        } else {
          const inserted = await client.query<RedemptionRow>(
            `INSERT INTO voucher_redemptions (
               id, voucher_id, order_id, user_id, discount_amount, currency,
               status, created_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
             RETURNING *`,
            [
              input.redemptionId,
              input.voucherId,
              input.orderId,
              input.userId,
              input.discountAmount,
              input.currency,
              input.status,
              input.now,
            ],
          );
          redemption = rowToRedemption(inserted.rows[0] as RedemptionRow);
        }

        await client.query('COMMIT');
        return { outcome: 'CLAIMED', redemption };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        if (isUniqueViolation(error)) {
          const existing = await findRedemption(client, input.orderId).catch(() => null);
          if (existing) return { outcome: 'ALREADY_CLAIMED', redemption: existing };
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async findRedemptionByOrderId(orderId: string): Promise<Redemption | null> {
      const client = await pool.connect();
      try {
        return await findRedemption(client, orderId);
      } finally {
        client.release();
      }
    },

    async release(orderId: string, now: Date): Promise<ReleaseOutcome> {
      const result = await pool.query<RedemptionRow>(
        `UPDATE voucher_redemptions
           SET status = 'RELEASED', released_at = $2, updated_at = $2
         WHERE order_id = $1 AND status <> 'RELEASED'
         RETURNING *`,
        [orderId, now],
      );
      const released = result.rows[0];
      if (released) {
        return { outcome: 'RELEASED', redemption: rowToRedemption(released) };
      }

      const existing = await pool.query<RedemptionRow>(
        'SELECT * FROM voucher_redemptions WHERE order_id = $1',
        [orderId],
      );
      const row = existing.rows[0];
      if (!row) return { outcome: 'NOT_FOUND' };
      return { outcome: 'ALREADY_RELEASED', redemption: rowToRedemption(row) };
    },

    async listRedemptions(
      voucherId: string,
      page: number,
      pageSize: number,
    ): Promise<Paginated<Redemption>> {
      const offset = (page - 1) * pageSize;
      const totalResult = await pool.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM voucher_redemptions WHERE voucher_id = $1',
        [voucherId],
      );
      const rows = await pool.query<RedemptionRow>(
        `SELECT * FROM voucher_redemptions
         WHERE voucher_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2 OFFSET $3`,
        [voucherId, pageSize, offset],
      );
      return {
        items: rows.rows.map(rowToRedemption),
        total: Number(totalResult.rows[0]?.count ?? 0),
        page,
        pageSize,
      };
    },

    async stats(voucherId: string): Promise<RedemptionStats> {
      const result = await pool.query<{
        reserved: number;
        redeemed: number;
        released: number;
        total_discount_amount: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'RESERVED')::int AS reserved,
           COUNT(*) FILTER (WHERE status = 'REDEEMED')::int AS redeemed,
           COUNT(*) FILTER (WHERE status = 'RELEASED')::int AS released,
           COALESCE(SUM(discount_amount) FILTER (WHERE status IN ('RESERVED', 'REDEEMED')), 0)::int AS total_discount_amount
         FROM voucher_redemptions
         WHERE voucher_id = $1`,
        [voucherId],
      );
      const row = result.rows[0];
      const reserved = row?.reserved ?? 0;
      const redeemed = row?.redeemed ?? 0;
      return {
        reserved,
        redeemed,
        released: row?.released ?? 0,
        total: reserved + redeemed,
        totalDiscountAmount: row?.total_discount_amount ?? 0,
      };
    },

    async campaignSummaries(): Promise<CampaignSummary[]> {
      const result = await pool.query<{
        campaign: string;
        total_codes: number;
        unused_codes: number;
        redeemed: number;
        released: number;
        active_codes: number;
        total_discount_amount: number;
      }>(
        `SELECT
           v.campaign,
           COUNT(*)::int AS total_codes,
           COUNT(*) FILTER (WHERE COALESCE(r.active_count, 0) = 0)::int AS unused_codes,
           COALESCE(SUM(r.active_count), 0)::int AS redeemed,
           COALESCE(SUM(r.released_count), 0)::int AS released,
           COUNT(*) FILTER (WHERE v.status = 'ACTIVE')::int AS active_codes,
           COALESCE(SUM(r.active_discount), 0)::int AS total_discount_amount
         FROM voucher_vouchers v
         LEFT JOIN (
           SELECT voucher_id,
                  COUNT(*) FILTER (WHERE status IN ('RESERVED', 'REDEEMED'))::int AS active_count,
                  COUNT(*) FILTER (WHERE status = 'RELEASED')::int AS released_count,
                  COALESCE(SUM(discount_amount) FILTER (WHERE status IN ('RESERVED', 'REDEEMED')), 0)::int AS active_discount
             FROM voucher_redemptions
            GROUP BY voucher_id
         ) r ON r.voucher_id = v.id
        WHERE v.campaign IS NOT NULL AND v.deleted_at IS NULL
        GROUP BY v.campaign
        ORDER BY v.campaign`,
      );
      return result.rows.map((row) => ({
        campaign: row.campaign,
        totalCodes: row.total_codes,
        unusedCodes: row.unused_codes,
        redeemed: row.redeemed,
        released: row.released,
        activeCodes: row.active_codes,
        totalDiscountAmount: row.total_discount_amount,
      }));
    },

    async campaignCodeRows(campaign: string): Promise<CampaignCodeRow[]> {
      const result = await pool.query<{
        code: string;
        status: Voucher['status'];
        usage_limit_total: number | null;
        usage_limit_per_user: number | null;
        expires_at: Date | null;
        redemptions: number;
      }>(
        `SELECT v.code, v.status, v.usage_limit_total, v.usage_limit_per_user,
                v.expires_at, COUNT(r.id)::int AS redemptions
           FROM voucher_vouchers v
           LEFT JOIN voucher_redemptions r ON r.voucher_id = v.id
          WHERE v.campaign = $1 AND v.deleted_at IS NULL
          GROUP BY v.id
          ORDER BY v.code`,
        [campaign.trim().toUpperCase()],
      );
      return result.rows.map((row) => ({
        code: row.code,
        status: row.status,
        usageLimitTotal: row.usage_limit_total === null ? null : Number(row.usage_limit_total),
        usageLimitPerUser:
          row.usage_limit_per_user === null ? null : Number(row.usage_limit_per_user),
        expiresAt: toIso(row.expires_at),
        redemptions: row.redemptions,
      }));
    },

    async campaignRedemptionRows(campaign: string): Promise<CampaignRedemptionRow[]> {
      const result = await pool.query<{
        code: string;
        order_id: string;
        user_id: string;
        discount_amount: number;
        currency: string;
        status: Redemption['status'];
        created_at: Date;
        released_at: Date | null;
      }>(
        `SELECT v.code, r.order_id, r.user_id, r.discount_amount, r.currency,
                r.status, r.created_at, r.released_at
           FROM voucher_redemptions r
           JOIN voucher_vouchers v ON v.id = r.voucher_id
          WHERE v.campaign = $1
          ORDER BY r.created_at DESC, r.id DESC`,
        [campaign.trim().toUpperCase()],
      );
      return result.rows.map((row) => ({
        code: row.code,
        orderId: row.order_id,
        userId: row.user_id,
        discountAmount: Number(row.discount_amount),
        currency: row.currency,
        status: row.status,
        createdAt: toIso(row.created_at) as string,
        releasedAt: toIso(row.released_at),
      }));
    },
  };
}
