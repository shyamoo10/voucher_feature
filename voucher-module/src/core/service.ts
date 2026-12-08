import { randomInt, randomUUID } from 'node:crypto';
import { computeDiscount, sumItems } from './discount';
import { evaluateVoucher, toVoucherSummary } from './eligibility';
import { failureToError, validationError, VoucherError } from './errors';
import type {
  AuthActor,
  CampaignCodeRow,
  CampaignRedemptionRow,
  CampaignSummary,
  Redemption,
  UsageCounts,
  ValidationResult,
  Voucher,
  VoucherEvent,
  VoucherSummary,
} from './types';
import type {
  BulkGenerateInput,
  CampaignImportInput,
  CampaignImportResult,
  CreateVoucherInput,
  Paginated,
  RedeemInput,
  UpdateVoucherInput,
  ValidationInput,
  VoucherDetail,
  VoucherListFilter,
  VoucherService,
  VoucherServiceDeps,
  VoucherUpdate,
} from './ports';
import {
  bulkGenerateSchema,
  campaignImportSchema,
  campaignParamSchema,
  voucherDefinitionSchema,
} from './validation';
import type { z } from 'zod';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Human-friendly code that avoids look-alike characters (0/O, 1/I). */
export function generateVoucherCode(length = 8): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeVoucherCode(code: string): string {
  return code.trim().toUpperCase();
}

const CODE_PATTERN = /^[A-Z0-9_-]{4,40}$/;

/** Campaign labels are stored upper-cased, like codes. */
export function normalizeCampaign(campaign: string): string {
  return campaign.trim().toUpperCase();
}

function zodDetails(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

function dropUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}

export function createVoucherService(deps: VoucherServiceDeps): VoucherService {
  const { repository, config } = deps;
  const clock = deps.clock ?? (() => new Date());
  const generateId = deps.generateId ?? (() => randomUUID());
  const logger = deps.logger;

  function assertEnabled(): void {
    if (!config.enabled) {
      throw new VoucherError('VOUCHER_DISABLED', 'The voucher feature is disabled.', 404);
    }
  }

  function assertAdmin(actor: AuthActor): void {
    if (!actor || typeof actor.userId !== 'string' || actor.userId.length === 0) {
      throw new VoucherError('UNAUTHORIZED', 'Authentication is required.', 401);
    }
    if (!actor.isAdmin) {
      throw new VoucherError('FORBIDDEN', 'Administrator access is required.', 403);
    }
  }

  function emit(event: VoucherEvent): void {
    if (!deps.onEvent) return;
    try {
      const result = deps.onEvent(event);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch((error: unknown) => {
          logger?.error?.('voucher event handler rejected', {
            event: event.type,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
    } catch (error) {
      logger?.error?.('voucher event handler threw', {
        event: event.type,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function findVoucherOrThrow(id: string): Promise<Voucher> {
    const voucher = await repository.findById(id);
    if (!voucher || voucher.deletedAt !== null) {
      throw failureToError('NOT_FOUND', { id });
    }
    return voucher;
  }

  function persistableVoucher(
    parsed: z.output<typeof voucherDefinitionSchema>,
    code: string,
    actor: AuthActor,
    now: Date,
  ): Voucher {
    const timestamp = now.toISOString();
    return {
      id: generateId(),
      code: normalizeVoucherCode(code),
      campaign: parsed.campaign ?? null,
      name: parsed.name,
      description: parsed.description ?? null,
      type: parsed.type,
      value: parsed.value,
      maxDiscountAmount: parsed.maxDiscountAmount ?? null,
      minOrderAmount: parsed.minOrderAmount,
      startsAt: parsed.startsAt ?? timestamp,
      expiresAt: parsed.expiresAt ?? null,
      status: parsed.status,
      usageLimitTotal: parsed.usageLimitTotal ?? null,
      usageLimitPerUser: parsed.usageLimitPerUser ?? null,
      eligibility: parsed.eligibility,
      stackable: parsed.stackable,
      currency: parsed.currency,
      createdBy: parsed.createdBy ?? actor.userId,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    };
  }

  async function usageFor(voucher: Voucher, userId: string): Promise<UsageCounts> {
    return repository.usageCounts(voucher.id, userId);
  }

  return {
    async validate(input: ValidationInput): Promise<ValidationResult> {
      assertEnabled();
      const now = clock();
      const voucher = await repository.findByCode(normalizeVoucherCode(input.code));
      if (!voucher || voucher.deletedAt !== null) {
        const subtotal = sumItems(input.context.cart.items);
        return {
          valid: false,
          discountAmount: 0,
          freeShipping: false,
          finalTotal: subtotal + input.context.cart.shippingFee,
          reason: 'NOT_FOUND',
          minOrderGap: 0,
          voucher: null,
        };
      }

      const usage = await usageFor(voucher, input.context.userId);
      return evaluateVoucher({ voucher, context: input.context, usage, now });
    },

    async redeem(input: RedeemInput) {
      assertEnabled();
      const now = clock();
      const voucher = await repository.findByCode(normalizeVoucherCode(input.code));
      if (!voucher || voucher.deletedAt !== null) {
        throw failureToError('NOT_FOUND', { code: input.code });
      }

      // Repeating the call for the same order must be a no-op, not an error,
      // even when the voucher has already hit a usage limit.
      const existing = await repository.findRedemptionByOrderId(input.orderId);
      if (existing && existing.status !== 'RELEASED') {
        if (existing.voucherId !== voucher.id) {
          throw failureToError('NOT_ELIGIBLE', { orderId: input.orderId });
        }
        const breakdown = computeDiscount(voucher, input.context.cart);
        return {
          redemption: existing,
          discountAmount: existing.discountAmount,
          freeShipping: breakdown.freeShipping,
          finalTotal: breakdown.finalTotal,
          voucher: toVoucherSummary(voucher),
        };
      }

      const usage = await usageFor(voucher, input.context.userId);
      const evaluation = evaluateVoucher({
        voucher,
        context: input.context,
        usage,
        now,
      });
      if (!evaluation.valid || evaluation.reason !== null || evaluation.voucher === null) {
        throw failureToError(evaluation.reason ?? 'NOT_ELIGIBLE', {
          minOrderGap: evaluation.minOrderGap,
        });
      }

      const claim = await repository.claim({
        redemptionId: generateId(),
        voucherId: voucher.id,
        code: voucher.code,
        orderId: input.orderId,
        userId: input.context.userId,
        discountAmount: evaluation.discountAmount,
        currency: voucher.currency,
        status: 'REDEEMED',
        now,
      });

      if (claim.outcome === 'TOTAL_LIMIT_REACHED') {
        throw failureToError('USAGE_LIMIT_REACHED');
      }
      if (claim.outcome === 'USER_LIMIT_REACHED') {
        throw failureToError('USER_LIMIT_REACHED');
      }

      if (claim.outcome === 'CLAIMED') {
        emit({
          type: 'voucher.redeemed',
          occurredAt: now.toISOString(),
          voucherId: voucher.id,
          code: voucher.code,
          orderId: input.orderId,
          userId: input.context.userId,
          redemptionId: claim.redemption.id,
          discountAmount: claim.redemption.discountAmount,
          currency: voucher.currency,
        });
      }

      return {
        redemption: claim.redemption,
        discountAmount: evaluation.discountAmount,
        freeShipping: evaluation.freeShipping,
        finalTotal: evaluation.finalTotal,
        voucher: evaluation.voucher,
      };
    },

    async release(input) {
      assertEnabled();
      const now = clock();
      const outcome = await repository.release(input.orderId, now);
      if (outcome.outcome === 'NOT_FOUND') {
        return { released: false, redemption: null, alreadyReleased: false };
      }
      if (outcome.outcome === 'ALREADY_RELEASED') {
        return {
          released: false,
          redemption: outcome.redemption,
          alreadyReleased: true,
        };
      }

      const redemption = outcome.redemption;
      emit({
        type: 'voucher.released',
        occurredAt: now.toISOString(),
        voucherId: redemption.voucherId,
        orderId: redemption.orderId,
        userId: redemption.userId,
        redemptionId: redemption.id,
      });
      return { released: true, redemption, alreadyReleased: false };
    },

    async create(input: CreateVoucherInput, actor: AuthActor): Promise<Voucher> {
      assertEnabled();
      assertAdmin(actor);
      const parsed = voucherDefinitionSchema.safeParse(input);
      if (!parsed.success) throw validationError(zodDetails(parsed.error));

      const now = clock();
      const code = normalizeVoucherCode(parsed.data.code ?? generateVoucherCode());
      return repository.create(persistableVoucher(parsed.data, code, actor, now));
    },

    async update(id: string, input: UpdateVoucherInput, actor: AuthActor): Promise<Voucher> {
      assertEnabled();
      assertAdmin(actor);
      const existing = await findVoucherOrThrow(id);

      const merged = {
        ...existing,
        ...dropUndefined(input as Record<string, unknown>),
      };
      const parsed = voucherDefinitionSchema.safeParse(merged);
      if (!parsed.success) throw validationError(zodDetails(parsed.error));

      const patch: VoucherUpdate = {
        code: parsed.data.code ? normalizeVoucherCode(parsed.data.code) : existing.code,
        campaign: parsed.data.campaign ?? null,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        type: parsed.data.type,
        value: parsed.data.value,
        maxDiscountAmount: parsed.data.maxDiscountAmount ?? null,
        minOrderAmount: parsed.data.minOrderAmount,
        startsAt: parsed.data.startsAt ?? existing.startsAt,
        expiresAt: parsed.data.expiresAt ?? null,
        status: parsed.data.status,
        usageLimitTotal: parsed.data.usageLimitTotal ?? null,
        usageLimitPerUser: parsed.data.usageLimitPerUser ?? null,
        eligibility: parsed.data.eligibility,
        stackable: parsed.data.stackable,
        currency: parsed.data.currency,
      };

      const updated = await repository.update(id, patch, clock());
      if (!updated) throw failureToError('NOT_FOUND', { id });
      return updated;
    },

    async get(id: string, actor: AuthActor): Promise<VoucherDetail> {
      assertEnabled();
      assertAdmin(actor);
      const voucher = await findVoucherOrThrow(id);
      return { voucher, stats: await repository.stats(id) };
    },

    async list(filter: VoucherListFilter, actor: AuthActor): Promise<Paginated<Voucher>> {
      assertEnabled();
      assertAdmin(actor);
      return repository.list({
        ...filter,
        page: Math.max(1, filter.page),
        pageSize: Math.min(100, Math.max(1, filter.pageSize)),
      });
    },

    async pause(id: string, actor: AuthActor): Promise<Voucher> {
      assertEnabled();
      assertAdmin(actor);
      await findVoucherOrThrow(id);
      const updated = await repository.update(id, { status: 'PAUSED' }, clock());
      if (!updated) throw failureToError('NOT_FOUND', { id });
      return updated;
    },

    async activate(id: string, actor: AuthActor): Promise<Voucher> {
      assertEnabled();
      assertAdmin(actor);
      await findVoucherOrThrow(id);
      const updated = await repository.update(id, { status: 'ACTIVE' }, clock());
      if (!updated) throw failureToError('NOT_FOUND', { id });
      return updated;
    },

    async remove(id: string, actor: AuthActor): Promise<void> {
      assertEnabled();
      assertAdmin(actor);
      await findVoucherOrThrow(id);
      const deleted = await repository.softDelete(id, clock());
      if (!deleted) throw failureToError('NOT_FOUND', { id });
    },

    async bulkGenerate(input: BulkGenerateInput, actor: AuthActor): Promise<Voucher[]> {
      assertEnabled();
      assertAdmin(actor);
      if (!Number.isInteger(input.count) || input.count < 1) {
        throw validationError([{ path: 'count', message: 'count must be a positive integer' }]);
      }
      if (input.count > config.maxBulkGenerate) {
        throw validationError([
          {
            path: 'count',
            message: `count must be at most ${config.maxBulkGenerate}`,
          },
        ]);
      }

      const parsed = bulkGenerateSchema.safeParse(input);
      if (!parsed.success) throw validationError(zodDetails(parsed.error));

      const now = clock();
      const created: Voucher[] = [];
      const usedCodes = new Set<string>();
      const attemptsPerCode = 20;

      for (let index = 0; index < parsed.data.count; index += 1) {
        let lastError: unknown = null;
        for (let attempt = 0; attempt < attemptsPerCode; attempt += 1) {
          const suffix = generateVoucherCode(parsed.data.codeLength);
          const code = normalizeVoucherCode(`${parsed.data.prefix ?? ''}${suffix}`);
          if (usedCodes.has(code)) continue;

          // Codes generated for a campaign are single-use unless the caller
          // says otherwise: one code belongs to one campaign recipient.
          const definition = voucherDefinitionSchema.safeParse({
            ...parsed.data,
            code,
            usageLimitTotal:
              parsed.data.campaign && parsed.data.usageLimitTotal == null
                ? 1
                : parsed.data.usageLimitTotal,
          });
          if (!definition.success) throw validationError(zodDetails(definition.error));

          try {
            const voucher = await repository.create(
              persistableVoucher(definition.data, code, actor, now),
            );
            usedCodes.add(code);
            created.push(voucher);
            lastError = null;
            break;
          } catch (error) {
            lastError = error;
            if (error instanceof VoucherError && error.code === 'CODE_TAKEN') continue;
            throw error;
          }
        }
        if (lastError !== null) {
          throw new VoucherError(
            'INTERNAL_ERROR',
            'Could not generate a unique voucher code.',
            500,
          );
        }
      }

      return created;
    },

    async listRedemptions(
      id: string,
      page: number,
      pageSize: number,
      actor: AuthActor,
    ): Promise<Paginated<Redemption>> {
      assertEnabled();
      assertAdmin(actor);
      await findVoucherOrThrow(id);
      return repository.listRedemptions(
        id,
        Math.max(1, page),
        Math.min(100, Math.max(1, pageSize)),
      );
    },

    async listAvailable(context): Promise<VoucherSummary[]> {
      assertEnabled();
      const now = clock();
      const page = await repository.list({
        status: 'ACTIVE',
        page: 1,
        pageSize: 100,
        includeDeleted: false,
      });

      const available: VoucherSummary[] = [];
      for (const voucher of page.items) {
        const usage = await usageFor(voucher, context.userId);
        const evaluation = evaluateVoucher({ voucher, context, usage, now });
        if (evaluation.valid && evaluation.voucher !== null) {
          available.push(evaluation.voucher);
        }
      }

      return available.sort((a, b) => a.minOrderAmount - b.minOrderAmount);
    },

    async listCampaigns(actor: AuthActor): Promise<CampaignSummary[]> {
      assertEnabled();
      assertAdmin(actor);
      return repository.campaignSummaries();
    },

    async campaignCodeRows(campaign: string, actor: AuthActor): Promise<CampaignCodeRow[]> {
      assertEnabled();
      assertAdmin(actor);
      const parsed = campaignParamSchema.safeParse(campaign);
      if (!parsed.success) throw validationError(zodDetails(parsed.error));
      return repository.campaignCodeRows(parsed.data);
    },

    async campaignRedemptionRows(
      campaign: string,
      actor: AuthActor,
    ): Promise<CampaignRedemptionRow[]> {
      assertEnabled();
      assertAdmin(actor);
      const parsed = campaignParamSchema.safeParse(campaign);
      if (!parsed.success) throw validationError(zodDetails(parsed.error));
      return repository.campaignRedemptionRows(parsed.data);
    },

    async importCodes(
      campaign: string,
      input: CampaignImportInput,
      actor: AuthActor,
    ): Promise<CampaignImportResult> {
      assertEnabled();
      assertAdmin(actor);
      const parsed = campaignImportSchema.safeParse({ ...input, campaign });
      if (!parsed.success) throw validationError(zodDetails(parsed.error));

      const now = clock();
      const created: Voucher[] = [];
      const duplicates: string[] = [];
      const invalid: Array<{ code: string; reason: string }> = [];
      const seen = new Set<string>();

      for (const raw of parsed.data.codes) {
        const code = normalizeVoucherCode(raw);
        if (!CODE_PATTERN.test(code)) {
          invalid.push({
            code,
            reason: 'Code must be 4-40 characters using A-Z, 0-9, dash and underscore',
          });
          continue;
        }
        if (seen.has(code)) {
          duplicates.push(code);
          continue;
        }
        seen.add(code);

        const existing = await repository.findByCode(code);
        if (existing) {
          duplicates.push(code);
          continue;
        }

        const definition = voucherDefinitionSchema.safeParse({
          ...parsed.data.template,
          code,
          campaign: parsed.data.campaign,
        });
        if (!definition.success) throw validationError(zodDetails(definition.error));

        try {
          created.push(
            await repository.create(persistableVoucher(definition.data, code, actor, now)),
          );
        } catch (error) {
          // A concurrent import may have taken the code between the lookup and
          // the insert; report it like any other duplicate instead of failing.
          if (error instanceof VoucherError && error.code === 'CODE_TAKEN') {
            duplicates.push(code);
            continue;
          }
          throw error;
        }
      }

      return { created, duplicates, invalid };
    },
  };
}
