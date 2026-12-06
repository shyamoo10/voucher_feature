import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Field, Input, Notice, Select, Textarea } from '../../components/ui';
import { fromDatetimeLocal, fromMinorUnits, toDatetimeLocal, toMinorUnits } from '../../lib/format';
import type { CreateVoucherPayload, Voucher } from '../../lib/types';

export const CATEGORY_OPTIONS = [
  { id: 'electronics', label: 'Electronics' },
  { id: 'apparel', label: 'Apparel' },
  { id: 'home', label: 'Home' },
];

function checkMoney(
  raw: string | undefined,
  ctx: z.RefinementCtx,
  path: string,
  label: string,
): void {
  if (!raw) return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [path],
      message: `${label} must be zero or more.`,
    });
  }
}

const schema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(120),
    code: z.string().trim().max(40).optional(),
    description: z.string().trim().max(500).optional(),
    type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']),
    value: z.string(),
    maxDiscount: z.string().optional(),
    minOrder: z.string().optional(),
    usageLimitTotal: z.string().optional(),
    usageLimitPerUser: z.string().optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED']),
    startsAt: z.string().optional(),
    expiresAt: z.string().optional(),
    stackable: z.boolean(),
    firstOrderOnly: z.boolean(),
    categoryIds: z.array(z.string()),
    productIds: z.string().optional(),
    excludedProductIds: z.string().optional(),
    allowedUserIds: z.string().optional(),
  })
  .superRefine((values, ctx) => {
    if (values.code && values.code.length > 0 && !/^[A-Za-z0-9_-]{3,40}$/.test(values.code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['code'],
        message: 'Use 3–40 letters, numbers, dashes or underscores.',
      });
    }

    const value = Number(values.value);
    if (values.type === 'PERCENTAGE' && (!Number.isFinite(value) || value < 1 || value > 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'Percentage must be between 1 and 100.',
      });
    }
    if (values.type === 'FIXED_AMOUNT' && (!Number.isFinite(value) || value <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'Amount must be greater than zero.',
      });
    }

    checkMoney(values.maxDiscount, ctx, 'maxDiscount', 'Maximum discount');
    checkMoney(values.minOrder, ctx, 'minOrder', 'Minimum order');

    for (const [path, raw] of [
      ['usageLimitTotal', values.usageLimitTotal],
      ['usageLimitPerUser', values.usageLimitPerUser],
    ] as const) {
      if (!raw) continue;
      const limit = Number(raw);
      if (!Number.isInteger(limit) || limit < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message: 'Usage limits must be whole numbers of at least 1.',
        });
      }
    }

    if (values.startsAt && values.expiresAt) {
      if (new Date(values.expiresAt) <= new Date(values.startsAt)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expiresAt'],
          message: 'The end date must be after the start date.',
        });
      }
    }
  });

export type VoucherFormValues = z.infer<typeof schema>;

function splitList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function toVoucherPayload(values: VoucherFormValues, includeCode: boolean): CreateVoucherPayload {
  const value =
    values.type === 'FREE_SHIPPING'
      ? 0
      : values.type === 'PERCENTAGE'
        ? Number(values.value)
        : toMinorUnits(values.value);

  return {
    ...(includeCode && values.code ? { code: values.code.toUpperCase() } : {}),
    name: values.name,
    description: values.description ? values.description : null,
    type: values.type,
    value,
    maxDiscountAmount: values.maxDiscount ? toMinorUnits(values.maxDiscount) : null,
    minOrderAmount: values.minOrder ? toMinorUnits(values.minOrder) : 0,
    status: values.status,
    startsAt: fromDatetimeLocal(values.startsAt ?? '') ?? undefined,
    expiresAt: fromDatetimeLocal(values.expiresAt ?? ''),
    usageLimitTotal: values.usageLimitTotal ? Number(values.usageLimitTotal) : null,
    usageLimitPerUser: values.usageLimitPerUser ? Number(values.usageLimitPerUser) : null,
    stackable: values.stackable,
    currency: 'INR',
    eligibility: {
      productIds: splitList(values.productIds),
      categoryIds: values.categoryIds,
      excludedProductIds: splitList(values.excludedProductIds),
      firstOrderOnly: values.firstOrderOnly,
      allowedUserIds: splitList(values.allowedUserIds),
    },
  };
}

function defaultsFor(voucher: Voucher | undefined): VoucherFormValues {
  if (!voucher) {
    return {
      name: '',
      code: '',
      description: '',
      type: 'PERCENTAGE',
      value: '10',
      maxDiscount: '',
      minOrder: '',
      usageLimitTotal: '',
      usageLimitPerUser: '',
      status: 'ACTIVE',
      startsAt: toDatetimeLocal(new Date().toISOString()),
      expiresAt: '',
      stackable: false,
      firstOrderOnly: false,
      categoryIds: [],
      productIds: '',
      excludedProductIds: '',
      allowedUserIds: '',
    };
  }

  return {
    name: voucher.name,
    code: voucher.code,
    description: voucher.description ?? '',
    type: voucher.type,
    value:
      voucher.type === 'PERCENTAGE'
        ? String(voucher.value)
        : voucher.type === 'FIXED_AMOUNT'
          ? fromMinorUnits(voucher.value)
          : '0',
    maxDiscount: voucher.maxDiscountAmount ? fromMinorUnits(voucher.maxDiscountAmount) : '',
    minOrder: voucher.minOrderAmount ? fromMinorUnits(voucher.minOrderAmount) : '',
    usageLimitTotal: voucher.usageLimitTotal ? String(voucher.usageLimitTotal) : '',
    usageLimitPerUser: voucher.usageLimitPerUser ? String(voucher.usageLimitPerUser) : '',
    status: voucher.status,
    startsAt: toDatetimeLocal(voucher.startsAt),
    expiresAt: toDatetimeLocal(voucher.expiresAt),
    stackable: voucher.stackable,
    firstOrderOnly: voucher.eligibility.firstOrderOnly,
    categoryIds: voucher.eligibility.categoryIds,
    productIds: voucher.eligibility.productIds.join(', '),
    excludedProductIds: voucher.eligibility.excludedProductIds.join(', '),
    allowedUserIds: voucher.eligibility.allowedUserIds.join(', '),
  };
}

export interface VoucherFormProps {
  voucher?: Voucher;
  submitting?: boolean;
  error?: string | null;
  onSubmit: (payload: CreateVoucherPayload) => void;
  onCancel: () => void;
}

export default function VoucherForm({
  voucher,
  submitting = false,
  error,
  onSubmit,
  onCancel,
}: VoucherFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<VoucherFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultsFor(voucher),
  });

  const type = watch('type');
  const categoryIds = watch('categoryIds');

  return (
    <form
      className="space-y-4"
      onSubmit={handleSubmit((values) => onSubmit(toVoucherPayload(values, true)))}
      noValidate
    >
      {error && <Notice tone="error">{error}</Notice>}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="voucher-name" error={errors.name?.message}>
          <Input id="voucher-name" placeholder="Diwali 20% off" {...register('name')} />
        </Field>
        <Field
          label="Code"
          htmlFor="voucher-code-field"
          hint="Leave blank to auto-generate one."
          error={errors.code?.message}
        >
          <Input
            id="voucher-code-field"
            placeholder="DIWALI20"
            className="font-mono uppercase"
            {...register('code')}
          />
        </Field>
      </div>

      <Field label="Description" htmlFor="voucher-description" error={errors.description?.message}>
        <Textarea
          id="voucher-description"
          placeholder="Shown to customers in available offers."
          {...register('description')}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Type" htmlFor="voucher-type">
          <Select id="voucher-type" {...register('type')}>
            <option value="PERCENTAGE">Percentage</option>
            <option value="FIXED_AMOUNT">Fixed amount</option>
            <option value="FREE_SHIPPING">Free shipping</option>
          </Select>
        </Field>

        <Field
          label={type === 'PERCENTAGE' ? 'Value (%)' : type === 'FIXED_AMOUNT' ? 'Value (₹)' : 'Value'}
          htmlFor="voucher-value"
          error={errors.value?.message}
          hint={type === 'FREE_SHIPPING' ? 'Not used for free shipping.' : undefined}
        >
          <Input
            id="voucher-value"
            inputMode="decimal"
            disabled={type === 'FREE_SHIPPING'}
            {...register('value')}
          />
        </Field>

        <Field label="Status" htmlFor="voucher-status">
          <Select id="voucher-status" {...register('status')}>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="EXPIRED">Expired</option>
          </Select>
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Maximum discount (₹)"
          htmlFor="voucher-max-discount"
          hint="Optional cap for percentage offers."
          error={errors.maxDiscount?.message}
        >
          <Input id="voucher-max-discount" inputMode="decimal" {...register('maxDiscount')} />
        </Field>
        <Field
          label="Minimum order (₹)"
          htmlFor="voucher-min-order"
          error={errors.minOrder?.message}
        >
          <Input id="voucher-min-order" inputMode="decimal" {...register('minOrder')} />
        </Field>
        <Field
          label="Total usage limit"
          htmlFor="voucher-limit-total"
          hint="Blank means unlimited."
          error={errors.usageLimitTotal?.message}
        >
          <Input id="voucher-limit-total" inputMode="numeric" {...register('usageLimitTotal')} />
        </Field>
        <Field
          label="Per-user limit"
          htmlFor="voucher-limit-user"
          hint="Blank means unlimited."
          error={errors.usageLimitPerUser?.message}
        >
          <Input id="voucher-limit-user" inputMode="numeric" {...register('usageLimitPerUser')} />
        </Field>
        <Field label="Starts at" htmlFor="voucher-starts" error={errors.startsAt?.message}>
          <Input id="voucher-starts" type="datetime-local" {...register('startsAt')} />
        </Field>
        <Field label="Expires at" htmlFor="voucher-expires" error={errors.expiresAt?.message}>
          <Input id="voucher-expires" type="datetime-local" {...register('expiresAt')} />
        </Field>
      </div>

      <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3">
        <legend className="px-1 text-sm font-medium text-slate-700">Eligibility</legend>

        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" {...register('stackable')} />
            Can be combined with other offers
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" {...register('firstOrderOnly')} />
            First order only
          </label>
        </div>

        <div className="flex flex-wrap gap-3 pt-1 text-sm">
          {CATEGORY_OPTIONS.map((category) => (
            <label key={category.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300"
                checked={categoryIds.includes(category.id)}
                onChange={(event) => {
                  const next = event.target.checked
                    ? [...categoryIds, category.id]
                    : categoryIds.filter((id) => id !== category.id);
                  setValue('categoryIds', next, { shouldValidate: true });
                }}
              />
              {category.label}
            </label>
          ))}
        </div>

        <div className="grid gap-3 pt-1 sm:grid-cols-3">
          <Field label="Product IDs" htmlFor="voucher-product-ids" hint="Comma separated.">
            <Input id="voucher-product-ids" {...register('productIds')} />
          </Field>
          <Field label="Excluded product IDs" htmlFor="voucher-excluded-ids" hint="Comma separated.">
            <Input id="voucher-excluded-ids" {...register('excludedProductIds')} />
          </Field>
          <Field label="Allowed user IDs" htmlFor="voucher-allowed-users" hint="Comma separated.">
            <Input id="voucher-allowed-users" {...register('allowedUserIds')} />
          </Field>
        </div>
      </fieldset>

      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={submitting}>
          {voucher ? 'Save changes' : 'Create voucher'}
        </Button>
      </div>
    </form>
  );
}
