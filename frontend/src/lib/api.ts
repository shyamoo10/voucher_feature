import type {
  CartPayload,
  CreateVoucherPayload,
  ListParams,
  Paginated,
  RedeemResult,
  Redemption,
  RedemptionStats,
  ReleaseResult,
  ValidationResult,
  Voucher,
  VoucherSummary,
} from './types';

const API_BASE = '/api/v1/vouchers';

interface DemoIdentity {
  userId: string;
  isAdmin: boolean;
}

let identity: DemoIdentity = { userId: 'user-returning', isAdmin: false };

export function setDemoIdentity(next: DemoIdentity): void {
  identity = next;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-demo-user': identity.userId,
  };
  if (identity.isAdmin) headers['x-demo-admin'] = 'true';

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const body = text ? (JSON.parse(text) as unknown) : null;

  if (!response.ok) {
    const errorBody = body as { error?: { code?: string; message?: string; details?: unknown } } | null;
    throw new ApiError(
      response.status,
      errorBody?.error?.code ?? 'INTERNAL_ERROR',
      errorBody?.error?.message ?? response.statusText,
      errorBody?.error?.details,
    );
  }

  return body as T;
}

function body(payload: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(payload) };
}

interface CartContext {
  cart: CartPayload;
  isFirstOrder: boolean;
  userId: string;
}

function cartBody(context: CartContext): Record<string, unknown> {
  return {
    cart: context.cart,
    isFirstOrder: context.isFirstOrder,
    userId: context.userId,
  };
}

export const api = {
  validate(code: string, context: CartContext): Promise<ValidationResult> {
    return request<ValidationResult>('/validate', body({ code, ...cartBody(context) }));
  },

  redeem(code: string, orderId: string, context: CartContext): Promise<RedeemResult> {
    return request<RedeemResult>(
      '/redeem',
      body({ code, orderId, ...cartBody(context) }),
    );
  },

  release(orderId: string): Promise<ReleaseResult> {
    return request<ReleaseResult>('/release', body({ orderId }));
  },

  available(context: CartContext): Promise<{ vouchers: VoucherSummary[] }> {
    const query = new URLSearchParams({
      cart: JSON.stringify(context.cart),
      isFirstOrder: String(context.isFirstOrder),
    });
    return request<{ vouchers: VoucherSummary[] }>(`/available?${query.toString()}`);
  },

  list(params: ListParams): Promise<Paginated<Voucher>> {
    const query = new URLSearchParams({
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    if (params.search) query.set('search', params.search);
    if (params.status) query.set('status', params.status);
    if (params.type) query.set('type', params.type);
    return request<Paginated<Voucher>>(`/admin?${query.toString()}`);
  },

  detail(id: string): Promise<{ voucher: Voucher; stats: RedemptionStats }> {
    return request(`/admin/${encodeURIComponent(id)}`);
  },

  create(payload: CreateVoucherPayload): Promise<{ voucher: Voucher }> {
    return request('/admin', body(payload));
  },

  update(id: string, payload: Partial<CreateVoucherPayload>): Promise<{ voucher: Voucher }> {
    return request(`/admin/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  pause(id: string): Promise<{ voucher: Voucher }> {
    return request(`/admin/${encodeURIComponent(id)}/pause`, { method: 'POST' });
  },

  activate(id: string): Promise<{ voucher: Voucher }> {
    return request(`/admin/${encodeURIComponent(id)}/activate`, { method: 'POST' });
  },

  remove(id: string): Promise<void> {
    return request(`/admin/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  bulkGenerate(payload: CreateVoucherPayload & { count: number; prefix?: string }): Promise<{
    vouchers: Voucher[];
  }> {
    return request('/admin/bulk-generate', body(payload));
  },

  redemptions(
    id: string,
    page: number,
    pageSize = 10,
  ): Promise<Paginated<Redemption>> {
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    return request(`/admin/${encodeURIComponent(id)}/redemptions?${query.toString()}`);
  },
};
