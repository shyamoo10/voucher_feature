/**
 * Domain types for the voucher module.
 *
 * Money is always an integer in the smallest currency unit (paise, cents).
 * User, product and order identifiers are opaque strings.
 */

export type VoucherType = 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';

export type VoucherStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'EXPIRED';

export type RedemptionStatus = 'RESERVED' | 'REDEEMED' | 'RELEASED';

/** Every reason a voucher can be rejected. The HTTP layer maps these to codes. */
export type VoucherFailureReason =
  | 'EXPIRED'
  | 'NOT_STARTED'
  | 'MIN_ORDER_NOT_MET'
  | 'USAGE_LIMIT_REACHED'
  | 'USER_LIMIT_REACHED'
  | 'NOT_ELIGIBLE'
  | 'NOT_FOUND'
  | 'PAUSED'
  | 'NOT_STACKABLE';

export interface VoucherEligibility {
  /** Empty means "no product restriction". */
  productIds: string[];
  /** Empty means "no category restriction". */
  categoryIds: string[];
  /** Always excluded, whatever the other rules say. */
  excludedProductIds: string[];
  firstOrderOnly: boolean;
  /** Empty means "every user". */
  allowedUserIds: string[];
}

export interface Voucher {
  id: string;
  /** Stored upper-cased; lookups are case-insensitive. */
  code: string;
  name: string;
  description: string | null;
  type: VoucherType;
  /** PERCENTAGE: 1-100. FIXED_AMOUNT: minor units. FREE_SHIPPING: ignored. */
  value: number;
  /** Optional cap in minor units for PERCENTAGE/FIXED_AMOUNT. */
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  /** ISO-8601 timestamps. */
  startsAt: string;
  expiresAt: string | null;
  status: VoucherStatus;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
  eligibility: VoucherEligibility;
  stackable: boolean;
  currency: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CartItem {
  productId: string;
  categoryId?: string | null;
  name?: string;
  quantity: number;
  /** Unit price in minor units. */
  unitPrice: number;
}

export interface Cart {
  items: CartItem[];
  /** Minor units. Optional on input; the module recomputes it from items. */
  subtotal?: number;
  shippingFee: number;
  /** ISO-4217 code. Optional on input. */
  currency?: string;
}

/** Everything the module needs to know about the shopper and their cart. */
export interface VoucherContext {
  userId: string;
  isFirstOrder: boolean;
  cart: Cart;
  /** Codes already applied to this cart; used for the NOT_STACKABLE rule. */
  appliedVoucherCodes?: string[];
}

export interface Redemption {
  id: string;
  voucherId: string;
  orderId: string;
  userId: string;
  discountAmount: number;
  currency: string;
  status: RedemptionStatus;
  createdAt: string;
  updatedAt: string;
  releasedAt: string | null;
}

export interface UsageCounts {
  /** Redemptions that currently consume quota (RESERVED + REDEEMED). */
  total: number;
  /** The same, for one user. */
  byUser: number;
}

export interface RedemptionStats {
  /** Redemptions that currently consume quota (RESERVED + REDEEMED). */
  total: number;
  reserved: number;
  redeemed: number;
  released: number;
  totalDiscountAmount: number;
}

/** Compact voucher view safe to return to a storefront. */
export interface VoucherSummary {
  id: string;
  code: string;
  name: string;
  description: string | null;
  type: VoucherType;
  value: number;
  maxDiscountAmount: number | null;
  minOrderAmount: number;
  currency: string;
  startsAt: string;
  expiresAt: string | null;
  stackable: boolean;
  usageLimitTotal: number | null;
  usageLimitPerUser: number | null;
}

export interface ValidationResult {
  valid: boolean;
  /** Minor units actually taken off the bill. */
  discountAmount: number;
  freeShipping: boolean;
  finalTotal: number;
  reason: VoucherFailureReason | null;
  /**
   * For MIN_ORDER_NOT_MET: how much more (minor units) the shopper must add.
   * Zero for every other outcome.
   */
  minOrderGap: number;
  voucher: VoucherSummary | null;
}

export interface RedeemResult {
  redemption: Redemption;
  discountAmount: number;
  freeShipping: boolean;
  finalTotal: number;
  voucher: VoucherSummary;
}

export interface ReleaseResult {
  released: boolean;
  /** Present when the order had a redemption row. */
  redemption: Redemption | null;
  alreadyReleased: boolean;
}

export type VoucherEvent =
  | {
      type: 'voucher.redeemed';
      occurredAt: string;
      voucherId: string;
      code: string;
      orderId: string;
      userId: string;
      redemptionId: string;
      discountAmount: number;
      currency: string;
    }
  | {
      type: 'voucher.released';
      occurredAt: string;
      voucherId: string;
      orderId: string;
      userId: string;
      redemptionId: string;
    };

export interface AuthActor {
  userId: string;
  isAdmin: boolean;
}

export type LoggerLike = Partial<
  Record<
    'info' | 'warn' | 'error' | 'debug',
    (message: string, meta?: Record<string, unknown>) => void
  >
>;
