import { describe, expect, it } from 'vitest';

import type { LeaseSummaryDto } from '@/lib/api-schema';

import { TABS as LEASE_TABS } from '@/components/lettings/lease-record';
import { balanceKey, currentLeaseByUnit } from '@/components/lettings/record-tabs';
import { buildNavigation, buildQuickCreate } from '@/components/shell/navigation';
import {
  addDays,
  chequesQuery,
  compareAmounts,
  daysBetween,
  isAmount,
  isLiveLease,
  leaseCancellable,
  leaseEditable,
  ledgerWording,
  monthlyDates,
  noticeEnds,
  renewalsQuery,
  scaled,
  splitInstalments,
  sumMoney,
  sumTyped,
  unallocatedQuery,
  unscaled,
} from '@/lib/lettings';
import type { Grant } from '@/lib/session-types';
import arLettings from '@/messages/ar/lettings.json';
import enLettings from '@/messages/en/lettings.json';

describe('amounts (ADR-003 §5: decimal strings, one currency)', () => {
  it('accepts plain decimals up to the currency minor units', () => {
    expect(isAmount('1200')).toBe(true);
    expect(isAmount('1200.50')).toBe(true);
    expect(isAmount('1200.505')).toBe(false);
    expect(isAmount('1200.505', 3)).toBe(true);
    expect(isAmount('1,200')).toBe(false);
    expect(isAmount('-5')).toBe(false);
    expect(isAmount('')).toBe(false);
  });

  it('scales and unscales without floating point', () => {
    expect(scaled('0.1') + scaled('0.2')).toBe(scaled('0.3'));
    expect(scaled('-12.5')).toBe(-125000n);
    expect(scaled(' 7 ')).toBe(70000n);
    expect(() => scaled('abc')).toThrow('Not an amount');
    expect(unscaled(125000n)).toBe('12.50');
    expect(unscaled(-125000n)).toBe('-12.50');
    expect(unscaled(125000n, 0)).toBe('12');
    expect(unscaled(125005n, 3)).toBe('12.500');
  });

  it('adds one currency and refuses a mixture', () => {
    expect(sumMoney([{ amount: '100.10', currency: 'AED' }, { amount: '0.20', currency: 'AED' }], 'AED')).toEqual({ amount: '100.30', currency: 'AED' });
    expect(sumMoney([], 'KWD', 3)).toEqual({ amount: '0.000', currency: 'KWD' });
    expect(() => sumMoney([{ amount: '1', currency: 'USD' }], 'AED')).toThrow('Cannot add USD to AED');
  });

  it('adds typed amounts, ignoring blanks and anything not an amount', () => {
    expect(sumTyped(['10', '', ' 2.5 ', 'x', '1,0'])).toBe('12.50');
    expect(compareAmounts('10', '10.00')).toBe(0);
    expect(compareAmounts('9.99', '10')).toBe(-1);
    expect(compareAmounts('10.01', '10')).toBe(1);
  });
});

describe('dates', () => {
  it('adds days across months and years and counts days between dates', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-01-01', '2026-03-01')).toBe(59);
    expect(daysBetween('2026-03-01', '2026-01-01')).toBe(-59);
  });

  it('computes the notice end from the lease notice days, or nothing', () => {
    expect(noticeEnds('2026-12-01', 60)).toBe('2027-01-30');
    expect(noticeEnds('2026-12-01', null)).toBeNull();
    expect(noticeEnds('1 Dec', 30)).toBeNull();
  });

  it('spreads monthly dates keeping the day where the month has it', () => {
    expect(monthlyDates('2026-12-31', 4)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
    expect(monthlyDates('2027-01-15', 0)).toEqual([]);
  });
});

describe('queues (SH-3)', () => {
  it('asks for renewals due within 90 days, cheques within 3 days and unallocated receipts', () => {
    expect(Object.fromEntries(renewalsQuery('2026-12-09'))).toEqual({
      'filter[status]': 'active,notice_given',
      'filter[renewalStatus]': 'not_due,pending_decision',
      'filter[endDate][lte]': '2027-03-09',
      sort: 'endDate',
    });
    expect(Object.fromEntries(chequesQuery('2026-12-30'))).toEqual({ 'filter[status]': 'pending', 'filter[instrumentDate][lte]': '2027-01-02', sort: 'instrumentDate' });
    expect(chequesQuery('2026-12-09', 0).get('filter[instrumentDate][lte]')).toBe('2026-12-09');
    expect(Object.fromEntries(unallocatedQuery())).toEqual({ 'filter[unallocated]': 'true', sort: 'receivedOn' });
  });
});

describe('ledger wording (RL-1, PT-3)', () => {
  it('words entries from their parts so they can be translated', () => {
    expect(ledgerWording({ kind: 'charge', description: 'Rent December 2026' })).toEqual({ key: 'charge', values: { description: 'Rent December 2026' } });
    expect(ledgerWording({ kind: 'payment', description: 'x', paymentReference: 'RCT-1', chargeDescription: 'Rent' })).toEqual({ key: 'receipt', values: { reference: 'RCT-1', charge: 'Rent' } });
    expect(ledgerWording({ kind: 'payment', description: 'x', paymentReference: 'RCT-1' })).toEqual({ key: 'receipt', values: { reference: 'RCT-1', charge: '' } });
    expect(ledgerWording({ kind: 'reversal', description: 'x', paymentReference: 'RCT-2', paymentStatus: 'bounced', chargeDescription: 'Rent' })).toEqual({ key: 'reversal', values: { reference: 'RCT-2', charge: 'Rent', status: 'bounced' } });
    expect(ledgerWording({ kind: 'reversal', description: 'x', paymentReference: 'RCT-2' }).values.status).toBe('other');
    expect(ledgerWording({ kind: 'adjustment', description: 'x', chargeDescription: 'Rent', reason: 'Goodwill' })).toEqual({ key: 'adjustment', values: { charge: 'Rent', reason: 'Goodwill' } });
    expect(ledgerWording({ kind: 'adjustment', description: 'x', chargeDescription: 'Rent', reason: null }).values.reason).toBe('');
    expect(ledgerWording({ kind: 'adjustment', description: 'Credit', chargeDescription: null })).toEqual({ key: 'charge', values: { description: 'Credit' } });
    expect(ledgerWording({ kind: 'payment', description: 'Payment', paymentReference: null }).key).toBe('charge');
  });
});

describe('lease rules', () => {
  it('knows live, editable and cancellable statuses', () => {
    expect(['active', 'periodic', 'notice_given'].every(isLiveLease)).toBe(true);
    expect(isLiveLease('draft')).toBe(false);
    expect(leaseEditable('draft') && leaseEditable('pending_signature')).toBe(true);
    expect(leaseEditable('active')).toBe(false);
    expect(leaseCancellable('pending_signature')).toBe(true);
    expect(leaseCancellable('ended')).toBe(false);
  });

  it('splits a plan into instalments that add up exactly', () => {
    expect(splitInstalments('1000.00', 3)).toEqual(['333.33', '333.33', '333.34']);
    expect(splitInstalments('10', 4, 0)).toEqual(['2', '2', '2', '4']);
    expect(splitInstalments('1.000', 3, 3)).toEqual(['0.333', '0.333', '0.334']);
    expect(splitInstalments('100', 0)).toEqual([]);
    expect(splitInstalments('100', 1.5)).toEqual([]);
  });
});

/** Lettings grants of the system roles (migrations 0036 to 0040). */
const ROLES: Record<string, Record<string, Grant['scope']>> = {
  company_owner: { 'settings.manage': 'all', 'management_agreement.view': 'all', 'lease.view': 'all', 'lease.create': 'all', 'inspection.view': 'all', 'rent.view': 'all', 'payment.record': 'all', 'payment.allocate': 'all' },
  property_manager: { 'management_agreement.view': 'office', 'lease.view': 'office', 'lease.create': 'office', 'inspection.view': 'office', 'rent.view': 'office', 'payment.record': 'office', 'payment.allocate': 'office' },
  accountant: { 'lease.view': 'all', 'rent.view': 'all', 'payment.record': 'all', 'payment.allocate': 'all' },
  inspector: { 'inspection.view': 'assigned' },
  agent: { 'contact.view': 'own' },
};
const can = (role: string) => (permission: string) => {
  const scope = ROLES[role]![permission];
  return scope ? { key: permission, scope, isSensitive: false } : undefined;
};
const section = (role: string, id: string) => buildNavigation(can(role)).find((entry) => entry.id === id)?.items.map((item) => item.id);

describe('lettings navigation (SH-1, SH-3)', () => {
  it('shows lettings and rent by permission', () => {
    expect(section('property_manager', 'lettings')).toEqual(['agreements', 'leases', 'renewals', 'inspections']);
    expect(section('property_manager', 'rent')).toEqual(['charges', 'receipts', 'to-allocate', 'arrears', 'cheques']);
    expect(section('accountant', 'lettings')).toEqual(['leases', 'renewals']);
    expect(section('inspector', 'lettings')).toEqual(['inspections']);
    expect(section('inspector', 'rent')).toBeUndefined();
    expect(section('agent', 'lettings')).toBeUndefined();
    expect(section('company_owner', 'settings')).toContain('lettings-settings');
    expect(section('property_manager', 'settings') ?? []).not.toContain('lettings-settings');
  });

  it('keeps imports under receipts and offers lease and receipt in the create menu', () => {
    const receipts = buildNavigation(can('accountant')).flatMap((entry) => entry.items).find((item) => item.id === 'receipts');
    expect(receipts?.match).toEqual(['/rent/receipts', '/rent/imports']);
    expect(buildQuickCreate(can('property_manager')).map((item) => item.id)).toEqual(['lease', 'receipt']);
    expect(buildQuickCreate(can('accountant')).map((item) => item.id)).toEqual(['receipt']);
    expect(buildQuickCreate(can('inspector'))).toEqual([]);
  });
});

describe('record panels (X-C3, X-U1)', () => {
  const lease = (id: string, unitId: string, status: string) =>
    ({ id, status, unit: { id: unitId, name: unitId }, property: { id: 'p', name: 'p' } }) as unknown as LeaseSummaryDto;

  it('takes the live lease of each unit as its current lease', () => {
    const current = currentLeaseByUnit([lease('a', 'u1', 'active'), lease('b', 'u2', 'ended'), lease('c', 'u2', 'notice_given'), lease('d', 'u3', 'draft'), lease('e', 'u1', 'periodic')]);
    expect([...current.entries()].map(([unit, row]) => [unit, row.id])).toEqual([
      ['u1', 'a'],
      ['u2', 'c'],
    ]);
  });

  it('words a balance by its sign', () => {
    expect(balanceKey({ amount: '120.00', currency: 'GHS' })).toBe('owes');
    expect(balanceKey({ amount: '-5.50', currency: 'GHS' })).toBe('inCredit');
    expect(balanceKey({ amount: '0.00', currency: 'GHS' })).toBe('nothingOwed');
  });
});

describe('rent dashboard links (RD-1)', () => {
  it('opens each list with the figure\'s own filters and the dashboard office', async () => {
    const { listHref } = await import('@/components/lettings/rent-dashboard');
    expect(listHref('/rent/arrears', { asOf: '2026-08-04', 'filter[currency]': 'GHS', 'filter[owedIn]': '90+' }, null)).toBe('/rent/arrears?asOf=2026-08-04&filter[currency]=GHS&filter[owedIn]=90%2B');
    expect(listHref('/leases', { 'filter[status]': 'active,notice_given', 'filter[endDate][gte]': '2026-08-04', 'filter[endDate][lte]': '2026-09-03', unused: undefined }, 'office-1')).toBe(
      '/leases?filter[status]=active,notice_given&filter[endDate][gte]=2026-08-04&filter[endDate][lte]=2026-09-03&filter[officeId]=office-1',
    );
  });
});

describe('lease record tabs (X-L8)', () => {
  // Tab labels are looked up as `tab.${id}`, which the message check cannot see statically.
  it('has an English and an Arabic label for every tab', () => {
    for (const messages of [enLettings, arLettings]) {
      const labels: Record<string, string> = messages.tab;
      for (const id of LEASE_TABS) expect(labels[id], id).toBeTruthy();
    }
    expect(enLettings.tab.maintenance).toBe('Maintenance');
    expect(arLettings.tab.maintenance).toBe('الصيانة');
  });
});
