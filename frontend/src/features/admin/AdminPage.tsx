import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Notice,
  Select,
  Spinner,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useDemoSession } from '../../lib/demoSession';
import { formatDate, formatMoney } from '../../lib/format';
import { describeApiError } from '../../lib/messages';
import type { CreateVoucherPayload, Voucher, VoucherStatus, VoucherType } from '../../lib/types';
import BulkGenerateForm from './BulkGenerateForm';
import VoucherForm from './VoucherForm';

const PAGE_SIZE = 10;

const STATUS_TONES: Record<VoucherStatus, 'green' | 'slate' | 'amber' | 'rose'> = {
  ACTIVE: 'green',
  DRAFT: 'slate',
  PAUSED: 'amber',
  EXPIRED: 'rose',
};

function valueLabel(voucher: Voucher): string {
  if (voucher.type === 'PERCENTAGE') {
    return `${voucher.value}%${voucher.maxDiscountAmount ? ` · cap ${formatMoney(voucher.maxDiscountAmount)}` : ''}`;
  }
  if (voucher.type === 'FIXED_AMOUNT') return formatMoney(voucher.value);
  return 'Free shipping';
}

export default function AdminPage() {
  const { mode, setMode } = useDemoSession();
  const queryClient = useQueryClient();
  const isAdmin = mode === 'admin';

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<VoucherStatus | ''>('');
  const [type, setType] = useState<VoucherType | ''>('');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Voucher | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [createdCodes, setCreatedCodes] = useState<string[]>([]);

  const listQuery = useQuery({
    queryKey: ['admin-vouchers', search, status, type, page],
    queryFn: () => api.list({ search, status, type, page, pageSize: PAGE_SIZE }),
    enabled: isAdmin,
  });

  function refresh(): void {
    void queryClient.invalidateQueries({ queryKey: ['admin-vouchers'] });
  }

  const createMutation = useMutation({
    mutationFn: (payload: CreateVoucherPayload) => api.create(payload),
    onSuccess: ({ voucher }) => {
      setCreating(false);
      setNotice({ tone: 'success', text: `Created ${voucher.code}.` });
      refresh();
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: CreateVoucherPayload }) =>
      api.update(id, payload),
    onSuccess: ({ voucher }) => {
      setEditing(null);
      setNotice({ tone: 'success', text: `Saved ${voucher.code}.` });
      refresh();
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'pause' | 'activate' }) =>
      action === 'pause' ? api.pause(id) : api.activate(id),
    onSuccess: ({ voucher }) => {
      setNotice({
        tone: 'success',
        text: `${voucher.code} is now ${voucher.status.toLowerCase()}.`,
      });
      refresh();
    },
    onError: (error) => setNotice({ tone: 'error', text: describeApiError(error) }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.remove(id),
    onSuccess: () => {
      setNotice({ tone: 'success', text: 'Voucher deleted.' });
      refresh();
    },
    onError: (error) => setNotice({ tone: 'error', text: describeApiError(error) }),
  });

  const bulkMutation = useMutation({
    mutationFn: (payload: CreateVoucherPayload & { count: number; prefix?: string }) =>
      api.bulkGenerate(payload),
    onSuccess: ({ vouchers }) => {
      setCreatedCodes(vouchers.map((voucher) => voucher.code));
      setNotice({ tone: 'success', text: `Generated ${vouchers.length} codes.` });
      refresh();
    },
  });

  if (!isAdmin) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Admin tools</h1>
        <p className="mt-1 text-sm text-slate-600">
          Switch the demo mode switch in the header to <strong>Admin</strong> to manage vouchers.
        </p>
        <Button className="mt-4" onClick={() => setMode('admin')}>
          Switch to admin mode
        </Button>
      </Card>
    );
  }

  const data = listQuery.data;
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Vouchers</h1>
          <p className="text-sm text-slate-600">
            {data ? `${data.total} voucher${data.total === 1 ? '' : 's'}` : 'Loading…'}
          </p>
        </div>
        <Button variant="secondary" onClick={refresh} loading={listQuery.isFetching}>
          Refresh
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setCreatedCodes([]);
            bulkMutation.reset();
            setBulkOpen(true);
          }}
        >
          Bulk generate
        </Button>
        <Button
          onClick={() => {
            createMutation.reset();
            setCreating(true);
          }}
        >
          New voucher
        </Button>
      </div>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      <Card className="p-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setSearch(searchInput.trim());
          }}
        >
          <div className="min-w-48 flex-1">
            <label htmlFor="admin-search" className="mb-1 block text-sm font-medium text-slate-700">
              Search
            </label>
            <Input
              id="admin-search"
              value={searchInput}
              placeholder="Code or name"
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="admin-status" className="mb-1 block text-sm font-medium text-slate-700">
              Status
            </label>
            <Select
              id="admin-status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as VoucherStatus | '');
                setPage(1);
              }}
            >
              <option value="">All</option>
              <option value="ACTIVE">Active</option>
              <option value="DRAFT">Draft</option>
              <option value="PAUSED">Paused</option>
              <option value="EXPIRED">Expired</option>
            </Select>
          </div>
          <div>
            <label htmlFor="admin-type" className="mb-1 block text-sm font-medium text-slate-700">
              Type
            </label>
            <Select
              id="admin-type"
              value={type}
              onChange={(event) => {
                setType(event.target.value as VoucherType | '');
                setPage(1);
              }}
            >
              <option value="">All</option>
              <option value="PERCENTAGE">Percentage</option>
              <option value="FIXED_AMOUNT">Fixed amount</option>
              <option value="FREE_SHIPPING">Free shipping</option>
            </Select>
          </div>
          <Button type="submit">Search</Button>
        </form>
      </Card>

      <Card>
        {listQuery.isLoading && (
          <div className="flex items-center gap-2 px-4 py-10 text-sm text-slate-500">
            <Spinner className="h-4 w-4 text-slate-400" /> Loading vouchers…
          </div>
        )}

        {listQuery.isError && (
          <div className="p-4">
            <ErrorState
              message={describeApiError(listQuery.error)}
              onRetry={() => void listQuery.refetch()}
            />
          </div>
        )}

        {data && data.items.length === 0 && (
          <EmptyState
            title="No vouchers match these filters"
            description="Try clearing the search, or create a new voucher."
            action={
              <Button className="mt-2" onClick={() => setCreating(true)}>
                New voucher
              </Button>
            }
          />
        )}

        {data && data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <caption className="sr-only">Vouchers, page {data.page}</caption>
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-2">Code</th>
                  <th scope="col" className="px-4 py-2">Value</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" className="hidden px-4 py-2 sm:table-cell">Minimum</th>
                  <th scope="col" className="hidden px-4 py-2 md:table-cell">Usage limit</th>
                  <th scope="col" className="hidden px-4 py-2 md:table-cell">Expires</th>
                  <th scope="col" className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((voucher) => (
                  <tr key={voucher.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        to={`/admin/${voucher.id}`}
                        className="font-mono text-sm font-medium text-indigo-700 hover:underline"
                      >
                        {voucher.code}
                      </Link>
                      <p className="mt-0.5 text-xs text-slate-500">{voucher.name}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{valueLabel(voucher)}</td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONES[voucher.status]}>{voucher.status}</Badge>
                    </td>
                    <td className="hidden px-4 py-3 text-slate-700 sm:table-cell">
                      {voucher.minOrderAmount > 0 ? formatMoney(voucher.minOrderAmount) : '—'}
                    </td>
                    <td className="hidden px-4 py-3 text-slate-700 md:table-cell">
                      {voucher.usageLimitTotal ?? '∞'}
                      {voucher.usageLimitPerUser ? ` · ${voucher.usageLimitPerUser}/user` : ''}
                    </td>
                    <td className="hidden px-4 py-3 text-slate-700 md:table-cell">
                      {formatDate(voucher.expiresAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Link
                          to={`/admin/${voucher.id}`}
                          className="rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          Details
                        </Link>
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={
                            statusMutation.isPending &&
                            statusMutation.variables?.id === voucher.id
                          }
                          onClick={() =>
                            statusMutation.mutate({
                              id: voucher.id,
                              action: voucher.status === 'ACTIVE' ? 'pause' : 'activate',
                            })
                          }
                        >
                          {voucher.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50"
                          onClick={() => {
                            if (window.confirm(`Delete ${voucher.code}? This hides it from the API.`)) {
                              deleteMutation.mutate(voucher.id);
                            }
                          }}
                        >
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-sm">
          <p className="text-slate-600">
            Page {data?.page ?? 1} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </Card>

      <Modal open={creating} title="Create voucher" onClose={() => setCreating(false)}>
        <VoucherForm
          submitting={createMutation.isPending}
          error={createMutation.isError ? describeApiError(createMutation.error) : null}
          onSubmit={(payload) => createMutation.mutate(payload)}
          onCancel={() => setCreating(false)}
        />
      </Modal>

      <Modal open={editing !== null} title={`Edit ${editing?.code ?? ''}`} onClose={() => setEditing(null)}>
        {editing && (
          <VoucherForm
            voucher={editing}
            submitting={updateMutation.isPending}
            error={updateMutation.isError ? describeApiError(updateMutation.error) : null}
            onSubmit={(payload) => updateMutation.mutate({ id: editing.id, payload })}
            onCancel={() => setEditing(null)}
          />
        )}
      </Modal>

      <Modal open={bulkOpen} title="Bulk generate vouchers" onClose={() => setBulkOpen(false)}>
        <BulkGenerateForm
          submitting={bulkMutation.isPending}
          error={bulkMutation.isError ? describeApiError(bulkMutation.error) : null}
          createdCodes={createdCodes}
          onSubmit={(payload) => bulkMutation.mutate(payload)}
          onCancel={() => setBulkOpen(false)}
        />
      </Modal>
    </div>
  );
}
