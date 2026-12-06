import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Badge, Button, Card, Notice } from '../../components/ui';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { describeApiError } from '../../lib/messages';
import type { CartPayload, RedeemResult } from '../../lib/types';

interface ConfirmationState {
  orderId: string;
  result: RedeemResult | null;
  cart: CartPayload;
  subtotal: number;
  shippingFee: number;
}

export default function ConfirmationPage() {
  const { orderId = '' } = useParams();
  const location = useLocation();
  const state = location.state as ConfirmationState | null;
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const releaseMutation = useMutation({
    mutationFn: () => api.release(orderId),
    onSuccess: () => {
      setCancelled(true);
      setError(null);
    },
    onError: (releaseError) => setError(describeApiError(releaseError)),
  });

  if (!state) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Order {orderId}</h1>
        <p className="mt-1 text-sm text-slate-600">
          This confirmation page only keeps data for the current browser session. Open the shop to
          create a new order.
        </p>
        <Link
          to="/"
          className="mt-4 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
        >
          Back to the shop
        </Link>
      </Card>
    );
  }

  const discount = cancelled ? 0 : (state.result?.discountAmount ?? 0);
  const freeShipping = !cancelled && Boolean(state.result?.freeShipping);
  const shipping = freeShipping ? 0 : state.shippingFee;
  const total = cancelled
    ? state.subtotal + state.shippingFee
    : (state.result?.finalTotal ?? state.subtotal + state.shippingFee);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
              {cancelled ? 'Order cancelled' : 'Order confirmed'}
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900">
              {cancelled ? 'We cancelled this order' : 'Thanks, your order is in!'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Order reference <code className="rounded bg-slate-100 px-1.5 py-0.5">{state.orderId}</code>
            </p>
          </div>
          <Badge tone={cancelled ? 'rose' : 'green'}>{cancelled ? 'Cancelled' : 'Confirmed'}</Badge>
        </div>

        {state.result?.voucher && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <span className="font-mono text-xs text-slate-600">{state.result.voucher.code}</span>
            <span className="text-slate-800">{state.result.voucher.name}</span>
            {state.result.freeShipping && <Badge tone="indigo">Free shipping</Badge>}
            {cancelled && <Badge tone="slate">released</Badge>}
          </div>
        )}

        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-600">Items</dt>
            <dd className="font-medium">{formatMoney(state.subtotal, state.cart.currency)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-600">Shipping</dt>
            <dd className="font-medium">{freeShipping ? 'Free' : formatMoney(shipping, state.cart.currency)}</dd>
          </div>
          {discount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <dt>Voucher discount</dt>
              <dd className="font-medium">−{formatMoney(discount, state.cart.currency)}</dd>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold">
            <dt>Total</dt>
            <dd>{formatMoney(total, state.cart.currency)}</dd>
          </div>
        </dl>

        {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
        {cancelled && (
          <div className="mt-4">
            <Notice tone="info">
              The voucher usage was released, so it can be used on another order.
            </Notice>
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          {!cancelled && state.result && (
            <Button
              variant="secondary"
              loading={releaseMutation.isPending}
              onClick={() => releaseMutation.mutate()}
            >
              Cancel order
            </Button>
          )}
          <Link
            to="/"
            className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          >
            Continue shopping
          </Link>
        </div>
      </Card>
    </div>
  );
}
