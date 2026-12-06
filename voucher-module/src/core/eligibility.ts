import { computeDiscount, type DiscountBreakdown } from './discount';
import type {
  UsageCounts,
  ValidationResult,
  Voucher,
  VoucherContext,
  VoucherFailureReason,
  VoucherSummary,
} from './types';

export function toVoucherSummary(voucher: Voucher): VoucherSummary {
  return {
    id: voucher.id,
    code: voucher.code,
    name: voucher.name,
    description: voucher.description,
    type: voucher.type,
    value: voucher.value,
    maxDiscountAmount: voucher.maxDiscountAmount,
    minOrderAmount: voucher.minOrderAmount,
    currency: voucher.currency,
    startsAt: voucher.startsAt,
    expiresAt: voucher.expiresAt,
    stackable: voucher.stackable,
    usageLimitTotal: voucher.usageLimitTotal,
    usageLimitPerUser: voucher.usageLimitPerUser,
  };
}

export interface EvaluateInput {
  voucher: Voucher;
  context: VoucherContext;
  usage: UsageCounts;
  now: Date;
}

function evaluateReason(input: EvaluateInput, breakdown: DiscountBreakdown): VoucherFailureReason | null {
  const { voucher, context, usage, now } = input;

  if (voucher.status === 'PAUSED' || voucher.status === 'DRAFT') return 'PAUSED';
  if (voucher.status === 'EXPIRED') return 'EXPIRED';

  const nowMs = now.getTime();
  if (voucher.expiresAt !== null && Date.parse(voucher.expiresAt) <= nowMs) return 'EXPIRED';
  if (Date.parse(voucher.startsAt) > nowMs) return 'NOT_STARTED';

  const applied = context.appliedVoucherCodes ?? [];
  const otherCodes = applied.filter((code) => code.toUpperCase() !== voucher.code);
  if (!voucher.stackable && otherCodes.length > 0) return 'NOT_STACKABLE';

  if (breakdown.subtotal > 0 && breakdown.eligibleSubtotal === 0) return 'NOT_ELIGIBLE';
  if (voucher.type !== 'FREE_SHIPPING' && breakdown.eligibleSubtotal === 0) return 'NOT_ELIGIBLE';

  const allowedUsers = voucher.eligibility.allowedUserIds;
  if (allowedUsers.length > 0 && !allowedUsers.includes(context.userId)) return 'NOT_ELIGIBLE';
  if (voucher.eligibility.firstOrderOnly && !context.isFirstOrder) return 'NOT_ELIGIBLE';

  const cartCurrency = context.cart.currency;
  if (cartCurrency && cartCurrency.toUpperCase() !== voucher.currency.toUpperCase()) {
    return 'NOT_ELIGIBLE';
  }

  const comparableAmount = breakdown.eligibleSubtotal + breakdown.shippingFee;
  if (comparableAmount < voucher.minOrderAmount) return 'MIN_ORDER_NOT_MET';

  if (voucher.usageLimitTotal !== null && usage.total >= voucher.usageLimitTotal) {
    return 'USAGE_LIMIT_REACHED';
  }
  if (voucher.usageLimitPerUser !== null && usage.byUser >= voucher.usageLimitPerUser) {
    return 'USER_LIMIT_REACHED';
  }

  return null;
}

/**
 * Pure decision for one voucher against one cart.
 *
 * `usage` must come from the repository so this function stays free of I/O.
 * Returns a full `ValidationResult`, including amounts, even when rejected.
 */
export function evaluateVoucher(input: EvaluateInput): ValidationResult {
  const breakdown = computeDiscount(input.voucher, input.context.cart);
  const reason = evaluateReason(input, breakdown);
  const voucher = toVoucherSummary(input.voucher);

  if (reason !== null) {
    const eligible = breakdown.eligibleSubtotal + breakdown.shippingFee;
    return {
      valid: false,
      discountAmount: 0,
      freeShipping: false,
      finalTotal: breakdown.subtotal + breakdown.shippingFee,
      reason,
      minOrderGap:
        reason === 'MIN_ORDER_NOT_MET'
          ? Math.max(0, input.voucher.minOrderAmount - eligible)
          : 0,
      voucher,
    };
  }

  return {
    valid: true,
    discountAmount: breakdown.discountAmount,
    freeShipping: breakdown.freeShipping,
    finalTotal: breakdown.finalTotal,
    reason: null,
    minOrderGap: 0,
    voucher,
  };
}
