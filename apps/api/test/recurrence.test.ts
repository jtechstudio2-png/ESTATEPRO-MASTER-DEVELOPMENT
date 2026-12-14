import { describe, expect, it } from 'vitest';

import { after, occurrence, onOrAfter, parseRule, toRule, upcoming } from '../src/maintenance/recurrence.js';

/** P8-D12: the documented recurrence subset, counted from the first due date. */
describe('planned-maintenance recurrence (P8-D12)', () => {
  it('writes and reads the RFC 5545 subset, and refuses anything else', () => {
    expect(toRule({ frequency: 'monthly', interval: 6 })).toBe('FREQ=MONTHLY;INTERVAL=6');
    expect(parseRule('FREQ=WEEKLY;INTERVAL=2')).toEqual({ frequency: 'weekly', interval: 2 });
    for (const rule of ['FREQ=DAILY;INTERVAL=1', 'FREQ=MONTHLY;INTERVAL=0', 'FREQ=MONTHLY;INTERVAL=6;BYDAY=MO', 'FREQ=MONTHLY']) {
      expect(() => parseRule(rule), rule).toThrow();
    }
  });

  it('counts weeks, months and years from the first due date', () => {
    expect(occurrence('2027-01-04', { frequency: 'weekly', interval: 2 }, 3)).toBe('2027-02-15');
    expect(occurrence('2027-01-15', { frequency: 'monthly', interval: 6 }, 3)).toBe('2028-07-15');
    expect(occurrence('2027-03-31', { frequency: 'yearly', interval: 1 }, 2)).toBe('2029-03-31');
  });

  it('keeps the day of the first due date, falling on the last day of shorter months', () => {
    const monthly = { frequency: 'monthly', interval: 1 } as const;
    expect([0, 1, 2, 3, 13].map((n) => occurrence('2027-01-31', monthly, n))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29']);
    const yearly = { frequency: 'yearly', interval: 1 } as const;
    expect([0, 1, 4].map((n) => occurrence('2028-02-29', yearly, n))).toEqual(['2028-02-29', '2029-02-28', '2032-02-29']);
  });

  it('finds the next due date on or after, and strictly after, a date', () => {
    const six = { frequency: 'monthly', interval: 6 } as const;
    expect(onOrAfter('2027-01-31', six, '2026-06-01')).toBe('2027-01-31');
    expect(onOrAfter('2027-01-31', six, '2027-07-31')).toBe('2027-07-31');
    expect(after('2027-01-31', six, '2027-07-31')).toBe('2028-01-31');
    expect(onOrAfter('2027-01-31', six, '2031-02-01')).toBe('2031-07-31');
    const weekly = { frequency: 'weekly', interval: 1 } as const;
    expect(after('2027-01-04', weekly, '2027-01-04')).toBe('2027-01-11');
    expect(onOrAfter('2027-01-04', weekly, '2029-12-31')).toBe('2029-12-31');
  });

  it('lists the next due dates for the schedule preview', () => {
    expect(upcoming('2027-01-31', { frequency: 'monthly', interval: 1 }, '2027-02-01', 3)).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
    expect(upcoming('2027-03-01', { frequency: 'yearly', interval: 2 }, '2026-12-14', 3)).toEqual(['2027-03-01', '2029-03-01', '2031-03-01']);
  });
});
