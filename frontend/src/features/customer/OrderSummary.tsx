import type { ReactNode } from 'react';
import { formatMoney } from '../../lib/format';

export interface AppliedVoucher {
  code: string;
  name: string;
}

export interface OrderSummaryProps {
  itemCount: number;
  subtotal: number;
  shippingFee: number;
  discountAmount: number;
  freeShipping: boolean;
  total: number;
  currency?: string;
  appliedVoucher?: AppliedVoucher | null;
  onRemoveVoucher?: () => void;
  children?: ReactNode;
}

export default function OrderSummary({
  itemCount,
  subtotal,
  shippingFee,
  discountAmount,
  freeShipping,
  total,
  currency = 'INR',
  appliedVoucher = null,
  onRemoveVoucher,
  children,
}: OrderSummaryProps) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Order summary</h2>
        <p className="text-xs text-slate-500">
          {itemCount === 0
            ? 'Your cart is empty.'
            : `${itemCount} item${itemCount === 1 ? '' : 's'} in your cart.`}
        </p>
      </div>

      <dl className="space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-slate-600">Subtotal</dt>
          <dd className="font-medium text-slate-900">{formatMoney(subtotal, currency)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-600">Shipping</dt>
          <dd className="font-medium text-slate-900">
            {freeShipping ? 'Free' : formatMoney(shippingFee, currency)}
          </dd>
        </div>
        {discountAmount > 0 && (
          <div className="flex justify-between text-emerald-700">
            <dt>Voucher discount</dt>
            <dd className="font-medium">−{formatMoney(discountAmount, currency)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t border-slate-200 pt-2 text-base">
          <dt className="font-semibold text-slate-900">Total</dt>
          <dd className="font-semibold text-slate-900" data-testid="order-total">
            {formatMoney(total, currency)}
          </dd>
        </div>
      </dl>

      {appliedVoucher && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
              {appliedVoucher.code}
            </p>
            <p className="text-sm text-emerald-900">{appliedVoucher.name}</p>
          </div>
          {onRemoveVoucher && (
            <button
              type="button"
              onClick={onRemoveVoucher}
              className="rounded-md px-2 py-1 text-xs font-medium text-emerald-900 underline underline-offset-2 hover:bg-emerald-100"
            >
              Remove
            </button>
          )}
        </div>
      )}

      {children}
    </div>
  );
}
