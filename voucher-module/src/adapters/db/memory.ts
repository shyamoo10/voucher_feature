import { randomUUID } from 'node:crypto';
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
} from '../../core/types';

export interface MemoryRepositorySeed {
  vouchers?: Voucher[];
  redemptions?: Redemption[];
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function awaitingStatus(status: string): boolean {
  return status === 'RESERVED' || status === 'REDEEMED';
}

/**
 * In-memory adapter for tests and local prototyping.
 *
 * `claim` contains no `await` between reading and writing state, so it is
 * atomic on Node's single thread: concurrent calls cannot interleave.
 */
export function createMemoryVoucherRepository(seed: MemoryRepositorySeed = {}): VoucherRepository {
  const vouchers = new Map<string, Voucher>();
  const redemptions = new Map<string, Redemption>();
  const redemptionsByOrder = new Map<string, string>();

  for (const voucher of seed.vouchers ?? []) {
    vouchers.set(voucher.id, clone(voucher));
  }
  for (const redemption of seed.redemptions ?? []) {
    redemptions.set(redemption.id, clone(redemption));
    redemptionsByOrder.set(redemption.orderId, redemption.id);
  }

  function findByOrder(orderId: string): Redemption | null {
    const id = redemptionsByOrder.get(orderId);
    if (!id) return null;
    const found = redemptions.get(id);
    return found ? clone(found) : null;
  }

  function counts(voucherId: string, userId: string): UsageCounts {
    let total = 0;
    let byUser = 0;
    for (const redemption of redemptions.values()) {
      if (redemption.voucherId !== voucherId) continue;
      if (!awaitingStatus(redemption.status)) continue;
      total += 1;
      if (redemption.userId === userId) byUser += 1;
    }
    return { total, byUser };
  }

  function ensureUniqueCode(code: string, ignoreId?: string): void {
    const normalized = code.toUpperCase();
    for (const voucher of vouchers.values()) {
      if (voucher.id !== ignoreId && voucher.code.toUpperCase() === normalized) {
        throw new VoucherError('CODE_TAKEN', 'That voucher code is already in use.', 409, { code });
      }
    }
  }

  return {
    async create(voucher: Voucher): Promise<Voucher> {
      ensureUniqueCode(voucher.code);
      const stored = clone({ ...voucher, code: voucher.code.toUpperCase() });
      vouchers.set(stored.id, stored);
      return clone(stored);
    },

    async update(id: string, patch: VoucherUpdate, now: Date): Promise<Voucher | null> {
      const existing = vouchers.get(id);
      if (!existing || existing.deletedAt !== null) return null;
      if (patch.code !== undefined) ensureUniqueCode(patch.code, id);

      const updated: Voucher = {
        ...existing,
        ...clone(patch),
        code: (patch.code ?? existing.code).toUpperCase(),
        updatedAt: now.toISOString(),
      };
      vouchers.set(id, updated);
      return clone(updated);
    },

    async findById(id: string): Promise<Voucher | null> {
      const found = vouchers.get(id);
      return found ? clone(found) : null;
    },

    async findByCode(code: string): Promise<Voucher | null> {
      const normalized = code.toUpperCase();
      for (const voucher of vouchers.values()) {
        if (voucher.deletedAt === null && voucher.code.toUpperCase() === normalized) {
          return clone(voucher);
        }
      }
      return null;
    },

    async list(filter: VoucherListFilter): Promise<Paginated<Voucher>> {
      const search = filter.search?.toLowerCase();
      const matching = [...vouchers.values()]
        .filter((voucher) => (filter.includeDeleted ? true : voucher.deletedAt === null))
        .filter((voucher) => (filter.status ? voucher.status === filter.status : true))
        .filter((voucher) => (filter.type ? voucher.type === filter.type : true))
        .filter((voucher) =>
          filter.campaign
            ? voucher.campaign === filter.campaign.trim().toUpperCase()
            : true,
        )
        .filter((voucher) =>
          search
            ? voucher.code.toLowerCase().includes(search) ||
              voucher.name.toLowerCase().includes(search)
            : true,
        )
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

      const start = (filter.page - 1) * filter.pageSize;
      return {
        items: clone(matching.slice(start, start + filter.pageSize)),
        total: matching.length,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    },

    async softDelete(id: string, now: Date): Promise<boolean> {
      const existing = vouchers.get(id);
      if (!existing || existing.deletedAt !== null) return false;
      vouchers.set(id, {
        ...existing,
        deletedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      return true;
    },

    async usageCounts(voucherId: string, userId: string): Promise<UsageCounts> {
      return counts(voucherId, userId);
    },

    async claim(input: ClaimInput): Promise<ClaimResult> {
      const voucher = vouchers.get(input.voucherId);
      if (!voucher) {
        throw new VoucherError('NOT_FOUND', 'Voucher not found.', 404);
      }

      const existingId = redemptionsByOrder.get(input.orderId);
      const existing = existingId ? redemptions.get(existingId) ?? null : null;

      if (existing && existing.status !== 'RELEASED') {
        if (existing.voucherId !== input.voucherId) {
          throw new VoucherError(
            'NOT_ELIGIBLE',
            'This order already has a different voucher applied.',
            409,
          );
        }
        return { outcome: 'ALREADY_CLAIMED', redemption: clone(existing) };
      }

      const usage = counts(input.voucherId, input.userId);
      if (voucher.usageLimitTotal !== null && usage.total >= voucher.usageLimitTotal) {
        return { outcome: 'TOTAL_LIMIT_REACHED' };
      }
      if (voucher.usageLimitPerUser !== null && usage.byUser >= voucher.usageLimitPerUser) {
        return { outcome: 'USER_LIMIT_REACHED' };
      }

      const timestamp = input.now.toISOString();
      if (existing) {
        const reactivated: Redemption = {
          ...existing,
          voucherId: input.voucherId,
          userId: input.userId,
          discountAmount: input.discountAmount,
          currency: input.currency,
          status: input.status,
          updatedAt: timestamp,
          releasedAt: null,
        };
        redemptions.set(reactivated.id, reactivated);
        return { outcome: 'CLAIMED', redemption: clone(reactivated) };
      }

      const redemption: Redemption = {
        id: input.redemptionId || randomUUID(),
        voucherId: input.voucherId,
        orderId: input.orderId,
        userId: input.userId,
        discountAmount: input.discountAmount,
        currency: input.currency,
        status: input.status,
        createdAt: timestamp,
        updatedAt: timestamp,
        releasedAt: null,
      };
      redemptions.set(redemption.id, redemption);
      redemptionsByOrder.set(redemption.orderId, redemption.id);
      return { outcome: 'CLAIMED', redemption: clone(redemption) };
    },

    async findRedemptionByOrderId(orderId: string): Promise<Redemption | null> {
      return findByOrder(orderId);
    },

    async release(orderId: string, now: Date): Promise<ReleaseOutcome> {
      const id = redemptionsByOrder.get(orderId);
      const existing = id ? redemptions.get(id) : undefined;
      if (!existing) return { outcome: 'NOT_FOUND' };

      if (existing.status === 'RELEASED') {
        return { outcome: 'ALREADY_RELEASED', redemption: clone(existing) };
      }

      const released: Redemption = {
        ...existing,
        status: 'RELEASED',
        updatedAt: now.toISOString(),
        releasedAt: now.toISOString(),
      };
      redemptions.set(released.id, released);
      return { outcome: 'RELEASED', redemption: clone(released) };
    },

    async listRedemptions(
      voucherId: string,
      page: number,
      pageSize: number,
    ): Promise<Paginated<Redemption>> {
      const matching = [...redemptions.values()]
        .filter((redemption) => redemption.voucherId === voucherId)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
      const start = (page - 1) * pageSize;
      return {
        items: clone(matching.slice(start, start + pageSize)),
        total: matching.length,
        page,
        pageSize,
      };
    },

    async stats(voucherId: string): Promise<RedemptionStats> {
      let reserved = 0;
      let redeemed = 0;
      let released = 0;
      let totalDiscountAmount = 0;
      for (const redemption of redemptions.values()) {
        if (redemption.voucherId !== voucherId) continue;
        if (redemption.status === 'RESERVED') reserved += 1;
        else if (redemption.status === 'REDEEMED') redeemed += 1;
        else released += 1;
        if (awaitingStatus(redemption.status)) {
          totalDiscountAmount += redemption.discountAmount;
        }
      }
      return {
        reserved,
        redeemed,
        released,
        total: reserved + redeemed,
        totalDiscountAmount,
      };
    },

    async campaignSummaries(): Promise<CampaignSummary[]> {
      const summaries = new Map<string, CampaignSummary>();
      for (const voucher of vouchers.values()) {
        if (voucher.deletedAt !== null || voucher.campaign === null) continue;
        let summary = summaries.get(voucher.campaign);
        if (!summary) {
          summary = {
            campaign: voucher.campaign,
            totalCodes: 0,
            unusedCodes: 0,
            redeemed: 0,
            released: 0,
            activeCodes: 0,
            totalDiscountAmount: 0,
          };
          summaries.set(voucher.campaign, summary);
        }

        let active = 0;
        let released = 0;
        let discount = 0;
        for (const redemption of redemptions.values()) {
          if (redemption.voucherId !== voucher.id) continue;
          if (awaitingStatus(redemption.status)) {
            active += 1;
            discount += redemption.discountAmount;
          } else {
            released += 1;
          }
        }

        summary.totalCodes += 1;
        if (voucher.status === 'ACTIVE') summary.activeCodes += 1;
        if (active === 0) summary.unusedCodes += 1;
        summary.redeemed += active;
        summary.released += released;
        summary.totalDiscountAmount += discount;
      }
      return [...summaries.values()].sort((a, b) =>
        a.campaign < b.campaign ? -1 : a.campaign > b.campaign ? 1 : 0,
      );
    },

    async campaignCodeRows(campaign: string): Promise<CampaignCodeRow[]> {
      const normalized = campaign.trim().toUpperCase();
      return [...vouchers.values()]
        .filter((voucher) => voucher.deletedAt === null && voucher.campaign === normalized)
        .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
        .map((voucher) => {
          let count = 0;
          for (const redemption of redemptions.values()) {
            if (redemption.voucherId === voucher.id) count += 1;
          }
          return {
            code: voucher.code,
            status: voucher.status,
            usageLimitTotal: voucher.usageLimitTotal,
            usageLimitPerUser: voucher.usageLimitPerUser,
            expiresAt: voucher.expiresAt,
            redemptions: count,
          };
        });
    },

    async campaignRedemptionRows(campaign: string): Promise<CampaignRedemptionRow[]> {
      const normalized = campaign.trim().toUpperCase();
      return [...redemptions.values()]
        .filter((redemption) => vouchers.get(redemption.voucherId)?.campaign === normalized)
        .sort((a, b) => {
          if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
          return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
        })
        .map((redemption) => ({
          code: vouchers.get(redemption.voucherId)?.code ?? '',
          orderId: redemption.orderId,
          userId: redemption.userId,
          discountAmount: redemption.discountAmount,
          currency: redemption.currency,
          status: redemption.status,
          createdAt: redemption.createdAt,
          releasedAt: redemption.releasedAt,
        }));
    },
  };
}
