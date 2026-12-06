export const CURRENCY = 'INR';

const formatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: CURRENCY,
  maximumFractionDigits: 2,
});

export function formatMoney(minorUnits: number, currency = CURRENCY): string {
  if (currency !== CURRENCY) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minorUnits / 100);
  }
  return formatter.format(minorUnits / 100);
}

export function toMinorUnits(rupees: string | number): number {
  const value = typeof rupees === 'string' ? Number(rupees.replace(/,/g, '')) : rupees;
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

export function fromMinorUnits(minorUnits: number): string {
  return (minorUnits / 100).toFixed(2);
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/** Value to preload `<input type="datetime-local">` from an ISO timestamp. */
export function toDatetimeLocal(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export function fromDatetimeLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}
