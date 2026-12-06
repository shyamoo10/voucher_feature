import type { Cart, CartItem, Voucher, VoucherEligibility } from './types';

export interface DiscountBreakdown {
  /** Sum of every cart line, in minor units. */
  subtotal: number;
  shippingFee: number;
  /** Sum of the lines the voucher is allowed to discount. */
  eligibleSubtotal: number;
  discountAmount: number;
  freeShipping: boolean;
  finalTotal: number;
}

function nonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** Multiply quantity by unit price without ever producing a fractional amount. */
export function lineTotal(item: CartItem): number {
  return nonNegativeInt(item.quantity) * nonNegativeInt(item.unitPrice);
}

export function sumItems(items: CartItem[]): number {
  return items.reduce((total, item) => total + lineTotal(item), 0);
}

/**
 * An item is eligible unless a restriction excludes it.
 * - `excludedProductIds` always wins.
 * - A non-empty `productIds` list restricts to those products.
 * - A non-empty `categoryIds` list restricts to those categories.
 */
export function isItemEligible(item: CartItem, eligibility: VoucherEligibility): boolean {
  if (eligibility.excludedProductIds.includes(item.productId)) return false;
  if (eligibility.productIds.length > 0 && !eligibility.productIds.includes(item.productId)) {
    return false;
  }
  if (eligibility.categoryIds.length > 0) {
    const categoryId = item.categoryId ?? null;
    if (categoryId === null || !eligibility.categoryIds.includes(categoryId)) return false;
  }
  return true;
}

export function eligibleItems(cart: Cart, eligibility: VoucherEligibility): CartItem[] {
  return cart.items.filter((item) => isItemEligible(item, eligibility));
}

export function eligibleSubtotal(cart: Cart, eligibility: VoucherEligibility): number {
  return sumItems(eligibleItems(cart, eligibility));
}

/** Everything a discount calculation reads from a voucher. */
export type DiscountVoucher = Pick<
  Voucher,
  'type' | 'value' | 'maxDiscountAmount' | 'eligibility'
>;

/**
 * The single pure discount function. No I/O, no clock, no framework.
 *
 * Rules:
 * - Only eligible lines are discounted.
 * - PERCENTAGE rounds down, then the optional cap applies.
 * - FIXED_AMOUNT never exceeds the eligible subtotal.
 * - FREE_SHIPPING removes the shipping fee.
 * - The final total never drops below zero.
 */
export function computeDiscount(voucher: DiscountVoucher, cart: Cart): DiscountBreakdown {
  const subtotal = sumItems(cart.items);
  const shippingFee = nonNegativeInt(cart.shippingFee);
  const eligible = eligibleSubtotal(cart, voucher.eligibility);

  if (voucher.type === 'FREE_SHIPPING') {
    return {
      subtotal,
      shippingFee,
      eligibleSubtotal: eligible,
      discountAmount: shippingFee,
      freeShipping: true,
      finalTotal: subtotal,
    };
  }

  let raw = 0;
  if (voucher.type === 'PERCENTAGE') {
    raw = Math.floor((eligible * voucher.value) / 100);
  } else {
    raw = Math.min(voucher.value, eligible);
  }

  if (voucher.maxDiscountAmount !== null) {
    raw = Math.min(raw, voucher.maxDiscountAmount);
  }

  const discountAmount = Math.max(0, Math.min(raw, subtotal));
  return {
    subtotal,
    shippingFee,
    eligibleSubtotal: eligible,
    discountAmount,
    freeShipping: false,
    finalTotal: Math.max(0, subtotal + shippingFee - discountAmount),
  };
}
