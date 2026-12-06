import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  Notice,
  Spinner,
  Stat,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useDemoSession } from '../../lib/demoSession';
import { formatDate, formatMoney } from '../../lib/format';
import { describeApiError } from '../../lib/messages';
import type { RedemptionStatus } from '../../lib/types';
import VoucherForm from './VoucherForm';

const PAGE_SIZE = 10;

const REDEMPTION_TONES: Record<RedemptionStatus, 'green' | 'amber' | 'slate'> = {
  REDEEMED: 'green',
  RESERVED: 'amber',
  RELEASED: 'slate',
};

export default function VoucherDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { mode, setMode } = useDemoSession();
  const isAdmin = mode === 'admin';

  const [redemptionPage, setRedemptionPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['admin-voucher', id],
    queryFn: () => api.detail(id),
    enabled: isAdmin && Boolean(id),
  });

  const redemptionsQuery = useQuery({
    queryKey: ['admin-redemptions', id, redemptionPage],
    queryFn: () => api.redemptions(id, redemptionPage, PAGE_SIZE),
    enabled: isAdmin && Boolean(id),
  });

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: ['admin-voucher', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin-redemptions', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin-vouchers'] });
  }

  const updateMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.update>[1]) => api.update(id, payload),
    onSuccess: () => {
      setEditing(false);
      setNotice('Voucher saved.');
      refresh();
    },
  });

  const statusMutation = useMutation({
    mutationFn: (action: 'pause' | 'activate') =>
      action === 'pause' ? api.pause(id) : api.activate(id),
    onSuccess: () => {
      setNotice('Status updated.');
      refresh();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.remove(id),
    onSuccess: () => navigate('/admin'),
    onError: (error) => setNotice(describeApiError(error)),
  });

  if (!isAdmin) {
    return (
      <Card className="p-8 text-center">
        <p className="text-base font-semibold">Admin mode required</p>
        <p className="mt-1 text-sm text-slate-600">
          Switch the demo mode switch in the header to Admin.
        </p>
        <Button className="mt-4" onClick={() => setMode('admin')}>
          Switch to admin mode
        </Button>
      </Card>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <Card className="flex items-center gap-2 p-6 text-sm text-slate-500">
        <Spinner className="h-4 w-4 text-slate-400" /> Loading voucher…
      </Card>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="space-y-3">
        <Link to="/admin" className="text-sm text-indigo-700 hover:underline">
          ← Back to vouchers
        </Link>
        <ErrorState
          message={describeApiError(detailQuery.error)}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  const { voucher, stats } = detailQuery.data;
  const redemptions = redemptionsQuery.data;
  const totalPages = Math.max(1, Math.ceil((redemptions?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="mr-auto">
          <Link to="/admin" className="text-sm text-indigo-700 hover:underline">
            ← Back to vouchers
          </Link>
          <h1 className="mt-1 font-mono text-2xl font-semibold tracking-tight text-slate-900">
            {voucher.code}
          </h1>
          <p className="text-sm text-slate-600">{voucher.name}</p>
        </div>
        <Button variant="secondary" onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button
          variant="secondary"
          loading={statusMutation.isPending}
          onClick={() =>
            statusMutation.mutate(voucher.status === 'ACTIVE' ? 'pause' : 'activate')
          }
        >
          {voucher.status === 'ACTIVE' ? 'Pause' : 'Activate'}
        </Button>
        <Button
          variant="danger"
          loading={deleteMutation.isPending}
          onClick={() => {
            if (window.confirm(`Delete ${voucher.code}?`)) deleteMutation.mutate();
          }}
        >
          Delete
        </Button>
      </div>

      {notice && <Notice tone="success">{notice}</Notice>}
      {statusMutation.isError && (
        <Notice tone="error">{describeApiError(statusMutation.error)}</Notice>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Redeemed" value={stats.redeemed} hint="Orders that kept the voucher" />
        <Stat label="Released" value={stats.released} hint="Cancelled or refunded" />
        <Stat label="Active usage" value={stats.total} hint="Redeemed + reserved" />
        <Stat
          label="Discount given"
          value={formatMoney(stats.totalDiscountAmount, voucher.currency)}
        />
      </dl>

      <Card className="p-4">
        <h2 className="text-base font-semibold text-slate-900">Details</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Status</dt>
            <dd>
              <Badge tone={voucher.status === 'ACTIVE' ? 'green' : 'amber'}>{voucher.status}</Badge>
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Type</dt>
            <dd className="text-slate-900">
              {voucher.type === 'PERCENTAGE'
                ? `${voucher.value}% off`
                : voucher.type === 'FIXED_AMOUNT'
                  ? `${formatMoney(voucher.value, voucher.currency)} off`
                  : 'Free shipping'}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Minimum order</dt>
            <dd>{voucher.minOrderAmount ? formatMoney(voucher.minOrderAmount) : 'None'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Maximum discount</dt>
            <dd>{voucher.maxDiscountAmount ? formatMoney(voucher.maxDiscountAmount) : 'None'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Total usage limit</dt>
            <dd>{voucher.usageLimitTotal ?? 'Unlimited'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Per-user limit</dt>
            <dd>{voucher.usageLimitPerUser ?? 'Unlimited'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Valid from</dt>
            <dd>{formatDate(voucher.startsAt)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Valid until</dt>
            <dd>{formatDate(voucher.expiresAt)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Stackable</dt>
            <dd>{voucher.stackable ? 'Yes' : 'No'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Created by</dt>
            <dd className="font-mono text-xs">{voucher.createdBy ?? '—'}</dd>
          </div>
        </dl>

        <h3 className="mt-4 text-sm font-semibold text-slate-900">Eligibility</h3>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {voucher.eligibility.firstOrderOnly && <Badge tone="indigo">First order only</Badge>}
          {voucher.eligibility.categoryIds.map((category) => (
            <Badge key={category}>Category: {category}</Badge>
          ))}
          {voucher.eligibility.productIds.map((product) => (
            <Badge key={product}>Product: {product}</Badge>
          ))}
          {voucher.eligibility.excludedProductIds.map((product) => (
            <Badge key={product} tone="rose">Excluded: {product}</Badge>
          ))}
          {voucher.eligibility.allowedUserIds.map((user) => (
            <Badge key={user} tone="amber">User: {user}</Badge>
          ))}
          {!voucher.eligibility.firstOrderOnly &&
            voucher.eligibility.categoryIds.length === 0 &&
            voucher.eligibility.productIds.length === 0 &&
            voucher.eligibility.excludedProductIds.length === 0 &&
            voucher.eligibility.allowedUserIds.length === 0 && (
              <span className="text-slate-500">Everyone, every product.</span>
            )}
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Redemptions</h2>
          {redemptionsQuery.isFetching && <Spinner className="h-4 w-4 text-slate-400" />}
        </div>

        {redemptionsQuery.isError && (
          <div className="p-4">
            <ErrorState
              message={describeApiError(redemptionsQuery.error)}
              onRetry={() => void redemptionsQuery.refetch()}
            />
          </div>
        )}

        {redemptions && redemptions.items.length === 0 && (
          <EmptyState title="No redemptions yet" description="Orders that use this voucher will appear here." />
        )}

        {redemptions && redemptions.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-2">Order</th>
                  <th scope="col" className="px-4 py-2">User</th>
                  <th scope="col" className="px-4 py-2">Discount</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" className="px-4 py-2">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {redemptions.items.map((redemption) => (
                  <tr key={redemption.id}>
                    <td className="px-4 py-2 font-mono text-xs">{redemption.orderId}</td>
                    <td className="px-4 py-2 font-mono text-xs">{redemption.userId}</td>
                    <td className="px-4 py-2">{formatMoney(redemption.discountAmount)}</td>
                    <td className="px-4 py-2">
                      <Badge tone={REDEMPTION_TONES[redemption.status]}>{redemption.status}</Badge>
                    </td>
                    <td className="px-4 py-2 text-slate-600">{formatDate(redemption.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm">
          <p className="text-slate-600">
            Page {redemptions?.page ?? 1} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={redemptionPage <= 1}
              onClick={() => setRedemptionPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={redemptionPage >= totalPages}
              onClick={() => setRedemptionPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </Card>

      <Modal open={editing} title={`Edit ${voucher.code}`} onClose={() => setEditing(false)}>
        <VoucherForm
          voucher={voucher}
          submitting={updateMutation.isPending}
          error={updateMutation.isError ? describeApiError(updateMutation.error) : null}
          onSubmit={(payload) => updateMutation.mutate(payload)}
          onCancel={() => setEditing(false)}
        />
      </Modal>
    </div>
  );
}
