/**
 * Lettings rules the screens share (Phase 7 L6). Amounts are decimal strings
 * in one currency (ADR-003 §5): they are added as scaled integers, never as
 * floating point, and never across currencies. The API checks everything
 * again; these only let a form explain a problem before it is sent.
 */
import type { Money } from './format';

/** An amount as typed: digits, optionally a point and up to four decimals. */
export const AMOUNT_PATTERN = /^\d{1,13}(\.\d{1,4})?$/;

const SCALE = 4;
const FACTOR = 10n ** BigInt(SCALE);

/** "1,234.5" is not accepted: grouping separators are left to the formatter. */
export function isAmount(text: string, minorUnits = 2): boolean {
  if (!AMOUNT_PATTERN.test(text)) return false;
  const decimals = text.split('.')[1]?.length ?? 0;
  return decimals <= minorUnits;
}

/** A signed decimal string as an integer of ten-thousandths. */
export function scaled(amount: string): bigint {
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`Not an amount: ${amount}`);
  const fraction = (match[3] ?? '').padEnd(SCALE, '0').slice(0, SCALE);
  const value = BigInt(match[2]!) * FACTOR + BigInt(fraction);
  return match[1] ? -value : value;
}

/** Back to a decimal string with the currency's minor units. */
export function unscaled(value: bigint, minorUnits = 2): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / FACTOR;
  const fraction = (abs % FACTOR).toString().padStart(SCALE, '0').slice(0, minorUnits);
  return `${negative ? '-' : ''}${whole}${minorUnits > 0 ? `.${fraction}` : ''}`;
}

/** Adds amounts of one currency; refuses a mixture (no totals across currencies). */
export function sumMoney(items: Money[], currency: string, minorUnits = 2): Money {
  let total = 0n;
  for (const item of items) {
    if (item.currency !== currency) throw new Error(`Cannot add ${item.currency} to ${currency}`);
    total += scaled(item.amount);
  }
  return { amount: unscaled(total, minorUnits), currency };
}

/** Typed amounts (blank counts as nothing) added in one currency. */
export function sumTyped(values: string[], minorUnits = 2): string {
  let total = 0n;
  for (const value of values) if (value.trim() !== '' && AMOUNT_PATTERN.test(value.trim())) total += scaled(value.trim());
  return unscaled(total, minorUnits);
}

export function compareAmounts(a: string, b: string): number {
  const left = scaled(a);
  const right = scaled(b);
  return left === right ? 0 : left < right ? -1 : 1;
}

/** A calendar date plus whole days (business dates, no time zone). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whole days from one calendar date to another (negative when before). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Days ahead the shell counts for its queues (SH-3). */
export const RENEWAL_WINDOW_DAYS = 90;
export const CHEQUE_WINDOW_DAYS = 3;

/** Leases ending within 90 days with no renewal decision, oldest end first (SH-3 badge, LS-7). */
export function renewalsQuery(today: string): URLSearchParams {
  return new URLSearchParams({
    'filter[status]': 'active,notice_given',
    'filter[renewalStatus]': 'not_due,pending_decision',
    'filter[endDate][lte]': addDays(today, RENEWAL_WINDOW_DAYS),
    sort: 'endDate',
  });
}

/** Post-dated cheques to bank within three days, earliest first (SH-3 badge, RP-6). */
export function chequesQuery(today: string, withinDays = CHEQUE_WINDOW_DAYS): URLSearchParams {
  return new URLSearchParams({ 'filter[status]': 'pending', 'filter[instrumentDate][lte]': addDays(today, withinDays), sort: 'instrumentDate' });
}

/** Cleared receipts with money not yet allocated, oldest first (RP-5). */
export function unallocatedQuery(): URLSearchParams {
  return new URLSearchParams({ 'filter[unallocated]': 'true', sort: 'receivedOn' });
}

/** The notice period's end shown on LS-6: computed from the lease's notice days, not enforced as law (P7-D3). */
export function noticeEnds(givenOn: string, noticeDays: number | null): string | null {
  if (noticeDays === null || !/^\d{4}-\d{2}-\d{2}$/.test(givenOn)) return null;
  return addDays(givenOn, noticeDays);
}

export interface LedgerWording {
  key: 'charge' | 'receipt' | 'reversal' | 'adjustment';
  values: Record<string, string>;
}

/**
 * How a ledger entry is worded (RL-1, PT-3): from its parts, so the words are
 * in the reader's language; the API's own description is used for charges
 * (the charge's own text) and as a fallback.
 */
export function ledgerWording(entry: {
  kind: string;
  description: string;
  chargeDescription?: string | null;
  paymentReference?: string | null;
  paymentStatus?: string | null;
  reason?: string | null;
}): LedgerWording {
  const charge = entry.chargeDescription ?? '';
  if (entry.kind === 'payment' && entry.paymentReference) return { key: 'receipt', values: { reference: entry.paymentReference, charge } };
  if (entry.kind === 'reversal' && entry.paymentReference) return { key: 'reversal', values: { reference: entry.paymentReference, charge, status: entry.paymentStatus ?? 'other' } };
  if (entry.kind === 'adjustment' && entry.chargeDescription !== undefined && entry.chargeDescription !== null) return { key: 'adjustment', values: { charge, reason: entry.reason ?? '' } };
  return { key: 'charge', values: { description: entry.description } };
}

/** Lease statuses in which the tenancy is live (LS-1 "live", X-U1 current lease). */
export const LIVE_LEASE_STATUSES = ['active', 'periodic', 'notice_given'] as const;

export function isLiveLease(status: string): boolean {
  return (LIVE_LEASE_STATUSES as readonly string[]).includes(status);
}

/** Terms can change only before activation (LS-3: "Active leases change through rent reviews, renewals or notice"). */
export function leaseEditable(status: string): boolean {
  return status === 'draft' || status === 'pending_signature';
}

/** Leases that can be cancelled with a reason (LS-3). */
export function leaseCancellable(status: string): boolean {
  return status === 'draft' || status === 'pending_signature';
}

/** Equal instalments for a payment plan (AR-2): the remainder goes on the last one, so they add up exactly. */
export function splitInstalments(total: string, count: number, minorUnits = 2): string[] {
  if (count < 1 || !Number.isInteger(count)) return [];
  const step = 10n ** BigInt(SCALE - minorUnits);
  const all = scaled(total) / step;
  const each = all / BigInt(count);
  const parts = Array.from({ length: count }, () => each);
  parts[count - 1] = all - each * BigInt(count - 1);
  return parts.map((part) => unscaled(part * step, minorUnits));
}

/** Monthly due dates for instalments, starting on a date (AR-2), keeping the day where the month has it. */
export function monthlyDates(first: string, count: number): string[] {
  const [year, month, day] = first.split('-').map(Number) as [number, number, number];
  return Array.from({ length: count }, (_, index) => {
    const target = new Date(Date.UTC(year, month - 1 + index, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, last));
    return target.toISOString().slice(0, 10);
  });
}
