import { useState } from 'react';
import { Button, Field, Input, Notice, Select } from '../../components/ui';
import { toMinorUnits } from '../../lib/format';
import type { CreateVoucherPayload } from '../../lib/types';

export interface BulkFormProps {
  submitting?: boolean;
  error?: string | null;
  createdCodes: string[];
  onSubmit: (payload: CreateVoucherPayload & { count: number; prefix?: string }) => void;
  onCancel: () => void;
}

export default function BulkGenerateForm({
  submitting = false,
  error,
  createdCodes,
  onSubmit,
  onCancel,
}: BulkFormProps) {
  const [name, setName] = useState('Bulk generated voucher');
  const [prefix, setPrefix] = useState('GIFT-');
  const [count, setCount] = useState('10');
  const [type, setType] = useState<CreateVoucherPayload['type']>('FIXED_AMOUNT');
  const [value, setValue] = useState('100');
  const [minOrder, setMinOrder] = useState('');
  const [usageLimitPerUser, setUsageLimitPerUser] = useState('1');
  const [status, setStatus] = useState<CreateVoucherPayload['status']>('ACTIVE');
  const [formError, setFormError] = useState<string | null>(null);

  function submit(): void {
    const countNumber = Number(count);
    const valueNumber = Number(value);
    if (!name.trim()) return setFormError('Name is required.');
    if (!Number.isInteger(countNumber) || countNumber < 1 || countNumber > 200) {
      return setFormError('Count must be a whole number between 1 and 200.');
    }
    if (type === 'PERCENTAGE' && (!Number.isFinite(valueNumber) || valueNumber < 1 || valueNumber > 100)) {
      return setFormError('Percentage must be between 1 and 100.');
    }
    if (type === 'FIXED_AMOUNT' && (!Number.isFinite(valueNumber) || valueNumber <= 0)) {
      return setFormError('Amount must be greater than zero.');
    }

    setFormError(null);
    onSubmit({
      name: name.trim(),
      type,
      value: type === 'PERCENTAGE' ? valueNumber : toMinorUnits(value),
      minOrderAmount: minOrder ? toMinorUnits(minOrder) : 0,
      usageLimitPerUser: usageLimitPerUser ? Number(usageLimitPerUser) : null,
      status,
      startsAt: new Date().toISOString(),
      count: countNumber,
      prefix: prefix.trim().toUpperCase() || undefined,
    });
  }

  return (
    <div className="space-y-4">
      {(error || formError) && <Notice tone="error">{error ?? formError}</Notice>}

      {createdCodes.length > 0 && (
        <Notice tone="success">
          Created {createdCodes.length} code{createdCodes.length === 1 ? '' : 's'}:{' '}
          <span className="font-mono text-xs">
            {createdCodes.slice(0, 6).join(', ')}
            {createdCodes.length > 6 ? ', …' : ''}
          </span>
        </Notice>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="bulk-name">
          <Input id="bulk-name" value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Code prefix" htmlFor="bulk-prefix" hint="Codes look like PREFIX-AB12CD34.">
          <Input
            id="bulk-prefix"
            className="font-mono uppercase"
            value={prefix}
            onChange={(event) => setPrefix(event.target.value.toUpperCase())}
          />
        </Field>
        <Field label="How many" htmlFor="bulk-count" hint="1–200 per batch.">
          <Input
            id="bulk-count"
            inputMode="numeric"
            value={count}
            onChange={(event) => setCount(event.target.value)}
          />
        </Field>
        <Field label="Type" htmlFor="bulk-type">
          <Select
            id="bulk-type"
            value={type}
            onChange={(event) => setType(event.target.value as CreateVoucherPayload['type'])}
          >
            <option value="PERCENTAGE">Percentage</option>
            <option value="FIXED_AMOUNT">Fixed amount</option>
            <option value="FREE_SHIPPING">Free shipping</option>
          </Select>
        </Field>
        <Field
          label={type === 'PERCENTAGE' ? 'Value (%)' : 'Value (₹)'}
          htmlFor="bulk-value"
        >
          <Input
            id="bulk-value"
            inputMode="decimal"
            value={value}
            disabled={type === 'FREE_SHIPPING'}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <Field label="Minimum order (₹)" htmlFor="bulk-min-order">
          <Input
            id="bulk-min-order"
            inputMode="decimal"
            value={minOrder}
            onChange={(event) => setMinOrder(event.target.value)}
          />
        </Field>
        <Field label="Per-user limit" htmlFor="bulk-per-user" hint="Blank means unlimited.">
          <Input
            id="bulk-per-user"
            inputMode="numeric"
            value={usageLimitPerUser}
            onChange={(event) => setUsageLimitPerUser(event.target.value)}
          />
        </Field>
        <Field label="Status" htmlFor="bulk-status">
          <Select
            id="bulk-status"
            value={status}
            onChange={(event) => setStatus(event.target.value as CreateVoucherPayload['status'])}
          >
            <option value="ACTIVE">Active</option>
            <option value="DRAFT">Draft</option>
            <option value="PAUSED">Paused</option>
          </Select>
        </Field>
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Close
        </Button>
        <Button loading={submitting} onClick={submit}>
          Generate codes
        </Button>
      </div>
    </div>
  );
}
