import type { VoucherFailureReason } from './types';

export type VoucherErrorCode =
  | VoucherFailureReason
  | 'VALIDATION_ERROR'
  | 'VOUCHER_DISABLED'
  | 'CODE_TAKEN'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INTERNAL_ERROR'
  | 'RATE_LIMITED';

/** One error type for the whole module, so hosts can map it consistently. */
export class VoucherError extends Error {
  readonly code: VoucherErrorCode;
  readonly status: number;
  readonly details: unknown;

  constructor(code: VoucherErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'VoucherError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const STATUS_BY_REASON: Record<VoucherFailureReason, number> = {
  NOT_FOUND: 404,
  EXPIRED: 409,
  NOT_STARTED: 409,
  PAUSED: 409,
  MIN_ORDER_NOT_MET: 409,
  USAGE_LIMIT_REACHED: 409,
  USER_LIMIT_REACHED: 409,
  NOT_ELIGIBLE: 409,
  NOT_STACKABLE: 409,
};

const MESSAGE_BY_REASON: Record<VoucherFailureReason, string> = {
  NOT_FOUND: 'Voucher not found.',
  EXPIRED: 'This voucher has expired.',
  NOT_STARTED: 'This voucher is not active yet.',
  PAUSED: 'This voucher is currently unavailable.',
  MIN_ORDER_NOT_MET: 'Your order does not meet this voucher minimum amount.',
  USAGE_LIMIT_REACHED: 'This voucher has reached its usage limit.',
  USER_LIMIT_REACHED: 'You have already used this voucher the maximum number of times.',
  NOT_ELIGIBLE: 'This voucher cannot be applied to your order.',
  NOT_STACKABLE: 'This voucher cannot be combined with other vouchers.',
};

export function failureToError(reason: VoucherFailureReason, details?: unknown): VoucherError {
  return new VoucherError(reason, MESSAGE_BY_REASON[reason], STATUS_BY_REASON[reason], details);
}

export function validationError(details: unknown): VoucherError {
  return new VoucherError('VALIDATION_ERROR', 'Request validation failed.', 422, details);
}

export function isVoucherError(error: unknown): error is VoucherError {
  return error instanceof VoucherError;
}
