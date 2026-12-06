import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, EmptyState, ErrorState, Input, Notice, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { buildCart, cartSignature, FREE_SHIPPING_THRESHOLD, PRODUCTS } from '../../lib/cart';
import { useDemoSession } from '../../lib/demoSession';
import { formatMoney } from '../../lib/format';
import { describeApiError, describeReason } from '../../lib/messages';
import type { CartPayload, RedeemResult, ValidationResult, VoucherSummary } from '../../lib/types';
import OrderSummary from './OrderSummary';

interface ConfirmationState {
  orderId: string;
  result: RedeemResult | null;
  cart: CartPayload;
  subtotal: number;
  shippingFee: number;
}

function offerValue(offer: VoucherSummary): string {
  if (offer.type === 'PERCENTAGE') return `${offer.value}% off`;
  if (offer.type === 'FIXED_AMOUNT') return `${formatMoney(offer.value, offer.currency)} off`;
  return 'Free shipping';
}

export default function CheckoutPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { mode, user, isFirstOrder, setMode } = useDemoSession();

  const [quantities, setQuantities] = useState<Record<string, number>>({
    'p-headphones': 1,
    'p-mug': 2,
  });
  const [codeInput, setCodeInput] = useState('');
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(
    null,
  );

  const built = useMemo(() => buildCart(quantities), [quantities]);
  const signature = cartSignature(built.cart);
  const hasItems = built.items.length > 0;

  const context = useMemo(
    () => ({ cart: built.cart, isFirstOrder, userId: user.id }),
    [built.cart, isFirstOrder, user.id],
  );

  const availableQuery = useQuery({
    queryKey: ['available', signature, isFirstOrder, user.id],
    queryFn: () => api.available(context),
    enabled: hasItems,
  });

  const validationQuery = useQuery({
    queryKey: ['validate', appliedCode, signature, isFirstOrder, user.id],
    queryFn: () => api.validate(appliedCode ?? '', context),
    enabled: Boolean(appliedCode) && hasItems,
  });

  const validation: ValidationResult | null = validationQuery.data ?? null;
  const appliedValid = Boolean(appliedCode) && validation?.valid === true;
  const discountAmount = appliedValid ? (validation?.discountAmount ?? 0) : 0;
  const freeShipping = appliedValid ? (validation?.freeShipping ?? false) : false;

  const shipping = freeShipping ? 0 : built.shippingFee;
  const total = appliedValid
    ? (validation?.finalTotal ?? built.subtotal + shipping)
    : built.subtotal + shipping;

  function setQuantity(productId: string, quantity: number): void {
    setQuantities((current) => ({ ...current, [productId]: Math.max(0, quantity) }));
    setNotice(null);
  }

  const applyMutation = useMutation({
    mutationFn: (code: string) => api.validate(code, context),
    onSuccess: (result, code) => {
      if (result.valid) {
        setAppliedCode(code.trim().toUpperCase());
        setCodeInput(code.trim().toUpperCase());
        setNotice({ tone: 'success', text: describeReason(null) });
      } else {
        setAppliedCode(null);
        setNotice({ tone: 'error', text: describeReason(result.reason, result) });
      }
    },
    onError: (error) => {
      setAppliedCode(null);
      setNotice({ tone: 'error', text: describeApiError(error) });
    },
  });

  const redeemMutation = useMutation({
    mutationFn: async () => {
      const orderId = `demo-order-${Date.now().toString(36)}`;
      const result = appliedCode ? await api.redeem(appliedCode, orderId, context) : null;
      return { orderId, result };
    },
    onSuccess: ({ orderId, result }) => {
      const state: ConfirmationState = {
        orderId,
        result,
        cart: built.cart,
        subtotal: built.subtotal,
        shippingFee: built.shippingFee,
      };
      setAppliedCode(null);
      queryClient.invalidateQueries();
      navigate(`/order/${orderId}`, { state });
    },
    onError: (error) => setNotice({ tone: 'error', text: describeApiError(error) }),
  });

  const validationMessage =
    appliedCode && validation && !validation.valid
      ? describeReason(validation.reason, validation)
      : null;

  if (mode === 'admin') {
    return (
      <Card className="p-8 text-center">
        <p className="text-base font-semibold text-slate-900">You are in admin mode</p>
        <p className="mt-1 text-sm text-slate-600">
          Switch to customer mode to use the storefront checkout.
        </p>
        <Button className="mt-4" onClick={() => setMode('customer')}>
          Go to customer mode
        </Button>
      </Card>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Pick your things</h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <span className="font-medium">{user.label}</span>
            {isFirstOrder ? ' · first-order offers unlocked' : ''}
          </p>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          {PRODUCTS.map((product) => {
            const quantity = quantities[product.id] ?? 0;
            return (
              <Card key={product.id} className="flex flex-col p-4">
                <div className="flex items-start gap-3">
                  <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-slate-100 text-2xl">
                    {product.emoji}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-slate-900">{product.name}</h2>
                    <p className="text-xs text-slate-500">{product.categoryLabel}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500">{product.blurb}</p>
                  </div>
                </div>

                <div className="mt-auto flex items-center justify-between pt-4">
                  <p className="text-sm font-semibold text-slate-900">{formatMoney(product.price)}</p>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Remove one ${product.name}`}
                      onClick={() => setQuantity(product.id, quantity - 1)}
                      disabled={quantity === 0}
                    >
                      −
                    </Button>
                    <span
                      aria-live="polite"
                      aria-label={`${product.name} quantity`}
                      className="w-8 text-center text-sm font-medium"
                    >
                      {quantity}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Add one ${product.name}`}
                      onClick={() => setQuantity(product.id, quantity + 1)}
                    >
                      +
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>

        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Available offers</h2>
            {availableQuery.isFetching && <Spinner className="h-4 w-4 text-slate-400" />}
          </div>

          {!hasItems && (
            <EmptyState title="Add something to your cart" description="Offers appear once your cart has items." />
          )}

          {hasItems && availableQuery.isError && (
            <ErrorState
              message={describeApiError(availableQuery.error)}
              onRetry={() => void availableQuery.refetch()}
            />
          )}

          {hasItems && availableQuery.isLoading && (
            <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
              <Spinner className="h-4 w-4 text-slate-400" /> Loading offers…
            </p>
          )}

          {hasItems && availableQuery.data && availableQuery.data.vouchers.length === 0 && (
            <EmptyState
              title="No offers for this cart yet"
              description="Try changing the cart, or use a code from the demo seed list in the README."
            />
          )}

          {hasItems && availableQuery.data && availableQuery.data.vouchers.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100">
              {availableQuery.data.vouchers.map((offer) => (
                <li key={offer.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="indigo">{offerValue(offer)}</Badge>
                      <span className="text-xs font-mono text-slate-500">{offer.code}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-900">{offer.name}</p>
                    {offer.description && (
                      <p className="text-xs text-slate-500">{offer.description}</p>
                    )}
                    {offer.minOrderAmount > 0 && (
                      <p className="text-xs text-slate-500">
                        Minimum spend {formatMoney(offer.minOrderAmount, offer.currency)}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={applyMutation.isPending && applyMutation.variables === offer.code}
                    onClick={() => applyMutation.mutate(offer.code)}
                  >
                    Apply
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card className="p-5">
          <OrderSummary
            itemCount={built.itemCount}
            subtotal={built.subtotal}
            shippingFee={shipping}
            discountAmount={discountAmount}
            freeShipping={freeShipping}
            total={total}
            appliedVoucher={
              appliedCode && validation?.voucher
                ? { code: validation.voucher.code, name: validation.voucher.name }
                : null
            }
            onRemoveVoucher={() => {
              setAppliedCode(null);
              setCodeInput('');
              setNotice({ tone: 'info', text: 'Voucher removed.' });
            }}
          >
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!codeInput.trim()) {
                  setNotice({ tone: 'error', text: 'Enter a voucher code first.' });
                  return;
                }
                applyMutation.mutate(codeInput.trim());
              }}
            >
              <label htmlFor="voucher-code" className="sr-only">
                Voucher code
              </label>
              <Input
                id="voucher-code"
                value={codeInput}
                placeholder="Voucher code"
                autoComplete="off"
                onChange={(event) => setCodeInput(event.target.value.toUpperCase())}
              />
              <Button type="submit" loading={applyMutation.isPending}>
                Apply
              </Button>
            </form>

            {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
            {validationMessage && <Notice tone="error">{validationMessage}</Notice>}
            {appliedCode && validationQuery.isFetching && (
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <Spinner className="h-3 w-3 text-slate-400" /> Re-checking this voucher…
              </p>
            )}

            <Button
              className="w-full"
              size="md"
              disabled={!hasItems || (Boolean(appliedCode) && !appliedValid)}
              loading={redeemMutation.isPending}
              onClick={() => redeemMutation.mutate()}
            >
              Place order · {formatMoney(total)}
            </Button>
            <p className="text-center text-xs text-slate-500">
              Free shipping over {formatMoney(FREE_SHIPPING_THRESHOLD)}
            </p>
          </OrderSummary>
        </Card>
      </div>
    </div>
  );
}
