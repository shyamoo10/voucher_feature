import { formatMoney } from './format';
import type { FailureReason, ValidationResult } from './types';

const REASON_MESSAGES: Record<FailureReason, string> = {
  EXPIRED: 'This offer has expired. Try one of the other offers below.',
  NOT_STARTED: 'This offer is not active yet. Check back soon.',
  MIN_ORDER_NOT_MET: 'Your cart is below the minimum spend for this offer.',
  USAGE_LIMIT_REACHED: 'This offer has been fully claimed. Try another one.',
  USER_LIMIT_REACHED: 'You have already used this offer the maximum number of times.',
  NOT_ELIGIBLE: 'This offer does not apply to the items or account in this cart.',
  NOT_FOUND: 'We could not find that code. Check the spelling and try again.',
  PAUSED: 'This offer is paused right now.',
  NOT_STACKABLE: 'This offer cannot be combined with other offers.',
};

export function describeReason(reason: FailureReason | null, result?: ValidationResult): string {
  if (reason === null) return 'Offer applied.';

  if (reason === 'MIN_ORDER_NOT_MET' && result) {
    const gap = result.minOrderGap;
    const currency = result.voucher?.currency ?? 'INR';
    if (gap > 0) {
      return `Add ${formatMoney(gap, currency)} more to your cart to use this offer.`;
    }
  }

  return REASON_MESSAGES[reason];
}

export function describeApiError(error: unknown): string {
  if (error instanceof Error && 'code' in error) {
    const code = (error as { code?: string }).code;
    if (code && code in REASON_MESSAGES) {
      return REASON_MESSAGES[code as FailureReason];
    }
    if (code === 'RATE_LIMITED') return 'Too many attempts. Please wait a moment and try again.';
    if (code === 'VOUCHER_DISABLED') return 'The voucher feature is turned off on this server.';
    if (code === 'VALIDATION_ERROR') return 'Some details look invalid. Please check and try again.';
    if (code === 'UNAUTHORIZED') return 'Please choose a demo user first.';
    if (code === 'FORBIDDEN') return 'Admin mode is required for this action.';
  }
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}
