export type VoucherType = 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE_SHIPPING';
export type VoucherStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'EXPIRED';
export type RedemptionStatus = 'RESERVED' | 'REDEEMED' | 'RELEASED';

export type FailureReason =
  | 'EXPIRED'
  | 'NOT_STARTED'
  | 'MIN_ORDER_NOT_MET'
  | 'USAGE_LIMIT_REACHED'
  | 'USER_LIMIT_REACHED'
  | 'NOT_ELIGIBLE'
  | 'NOT_FOUND'
  | 'PAUSED'
  | 'NOT_STACKABLE';

export interface Eligibility {
  productIds: string[];
  categoryIds: string[];
  excludedProductIds: string[];
  firstOrderOnly: boolean;
  allowedUserIds: string[];
}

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

export interface Voucher extends VoucherSummary {
  status: VoucherStatus;
  eligibility: Eligibility;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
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

export interface RedemptionStats {
  reserved: number;
  redeemed: number;
  released: number;
  total: number;
  byUser: number;
  totalDiscountAmount: number;
}

export interface ValidationResult {
  valid: boolean;
  discountAmount: number;
  freeShipping: boolean;
  finalTotal: number;
  reason: FailureReason | null;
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
  redemption: Redemption | null;
  alreadyReleased: boolean;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CartItemPayload {
  productId: string;
  categoryId?: string;
  name?: string;
  quantity: number;
  unitPrice: number;
}

export interface CartPayload {
  items: CartItemPayload[];
  subtotal: number;
  shippingFee: number;
  currency: string;
}

export interface CreateVoucherPayload {
  code?: string;
  name: string;
  description?: string | null;
  type: VoucherType;
  value: number;
  maxDiscountAmount?: number | null;
  minOrderAmount?: number;
  startsAt?: string;
  expiresAt?: string | null;
  status?: VoucherStatus;
  usageLimitTotal?: number | null;
  usageLimitPerUser?: number | null;
  eligibility?: Partial<Omit<Eligibility, 'productIds' | 'categoryIds' | 'excludedProductIds' | 'allowedUserIds'>> & {
    productIds?: string[];
    categoryIds?: string[];
    excludedProductIds?: string[];
    allowedUserIds?: string[];
  };
  stackable?: boolean;
  currency?: string;
}

export interface ListParams {
  search?: string;
  status?: VoucherStatus | '';
  type?: VoucherType | '';
  page: number;
  pageSize: number;
}
