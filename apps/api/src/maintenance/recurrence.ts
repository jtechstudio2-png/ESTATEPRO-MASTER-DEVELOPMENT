/**
 * Planned-maintenance recurrence (P8-D12): the documented subset of RFC 5545
 * — FREQ=WEEKLY, MONTHLY or YEARLY with INTERVAL=n — counted from the first
 * due date. Dates are calendar dates in the property's time zone (no time of
 * day). A monthly or yearly occurrence whose day does not exist in its month
 * falls on the month's last day (31 January, every month: 28 or 29 February,
 * 31 March, 30 April…), and the day of the first due date is kept for the
 * months after.
 */
export const FREQUENCIES = ['weekly', 'monthly', 'yearly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export interface Recurrence {
  frequency: Frequency;
  interval: number;
}

/** The largest interval per frequency (about ten years). */
export const MAX_INTERVAL: Record<Frequency, number> = { weekly: 52, monthly: 99, yearly: 10 };

const RULE = /^FREQ=(WEEKLY|MONTHLY|YEARLY);INTERVAL=([1-9][0-9]?)$/;

export function toRule(recurrence: Recurrence): string {
  return `FREQ=${recurrence.frequency.toUpperCase()};INTERVAL=${recurrence.interval}`;
}

export function parseRule(rule: string): Recurrence {
  const match = RULE.exec(rule);
  if (!match) throw new Error(`Not a supported recurrence rule: ${rule}`);
  return { frequency: match[1]!.toLowerCase() as Frequency, interval: Number(match[2]) };
}

/** The n-th due date (n = 0 is the first). */
export function occurrence(startsOn: string, recurrence: Recurrence, n: number): string {
  const [year, month, day] = startsOn.split('-').map(Number) as [number, number, number];
  if (recurrence.frequency === 'weekly') {
    return new Date(Date.UTC(year, month - 1, day + 7 * recurrence.interval * n)).toISOString().slice(0, 10);
  }
  const months = (recurrence.frequency === 'monthly' ? 1 : 12) * recurrence.interval * n;
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

/** The first due date on or after `date`. */
export function onOrAfter(startsOn: string, recurrence: Recurrence, date: string): string {
  if (date <= startsOn) return startsOn;
  // An estimate from the elapsed days, then step until on or after the date.
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / 86_400_000;
  const period = recurrence.frequency === 'weekly' ? 7 * recurrence.interval : (recurrence.frequency === 'monthly' ? 30.44 : 365.25) * recurrence.interval;
  let n = Math.max(0, Math.floor(days / period) - 1);
  while (occurrence(startsOn, recurrence, n) < date) n += 1;
  while (n > 0 && occurrence(startsOn, recurrence, n - 1) >= date) n -= 1;
  return occurrence(startsOn, recurrence, n);
}

/** The first due date strictly after `date`. */
export function after(startsOn: string, recurrence: Recurrence, date: string): string {
  const next = onOrAfter(startsOn, recurrence, date);
  return next > date ? next : onOrAfter(startsOn, recurrence, addDays(date, 1));
}

/** `count` due dates from `from` (inclusive). */
export function upcoming(startsOn: string, recurrence: Recurrence, from: string, count: number): string[] {
  const dates: string[] = [];
  let next = onOrAfter(startsOn, recurrence, from);
  while (dates.length < count) {
    dates.push(next);
    next = after(startsOn, recurrence, next);
  }
  return dates;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
