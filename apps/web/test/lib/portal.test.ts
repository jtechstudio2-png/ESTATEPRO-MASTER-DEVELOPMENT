import { describe, expect, it } from 'vitest';

import { worseThanMoveIn } from '@/components/lettings/inspections';
import { accessState } from '@/components/lettings/portal-access';
import { unwindActions } from '@/components/lettings/receipts';
import { KNOWN_METHODS, methodKey } from '@/components/portal/portal-context';
import { landlordNavigation, portalOf, tenantNavigation } from '@/components/portal/portal-shell';
import en from '@/messages/en/portal.json';
import ar from '@/messages/ar/portal.json';

describe('portal shell (PS-1)', () => {
  it('takes the portal from the path, else the first the person has', () => {
    expect(portalOf('/portal/landlord/properties/p1', ['tenant', 'landlord'])).toBe('landlord');
    expect(portalOf('/portal/tenant/documents', ['landlord', 'tenant'])).toBe('tenant');
    expect(portalOf('/portal', ['landlord'])).toBe('landlord');
    expect(portalOf('/portal', [])).toBe('tenant');
  });

  it('links My lease and Payments only with exactly one lease; guarantors get no payments (P7-D13)', () => {
    expect(tenantNavigation(undefined).map((item) => item.id)).toEqual(['home', 'documents']);
    expect(tenantNavigation([{ id: 'l1', capacity: 'tenant' }]).map((item) => item.href)).toEqual(['/portal/tenant', '/portal/tenant/leases/l1', '/portal/tenant/leases/l1/payments', '/portal/tenant/repairs', '/portal/tenant/documents']);
    expect(tenantNavigation([{ id: 'l1', capacity: 'guarantor' }]).map((item) => item.id)).toEqual(['home', 'lease', 'documents']);
    expect(tenantNavigation([{ id: 'l1', capacity: 'tenant' }, { id: 'l2', capacity: 'tenant' }]).map((item) => item.id)).toEqual(['home', 'repairs', 'documents']);
    // M6: repairs for tenants (not guarantors); approvals and repairs for landlords.
    expect(landlordNavigation().map((item) => item.href)).toEqual(['/portal/landlord', '/portal/landlord/approvals', '/portal/landlord/repairs', '/portal/landlord/documents']);
  });

  it('names known payment methods and falls back for a company’s own', () => {
    expect(methodKey('mobile_money')).toBe('method.mobile_money');
    expect(methodKey('crypto')).toBe('method.other');
    for (const code of [...KNOWN_METHODS, 'other']) {
      expect((en.method as Record<string, string>)[code]).toBeTruthy();
      expect((ar.method as Record<string, string>)[code]).toBeTruthy();
    }
  });
});

describe('staff panels', () => {
  it('offers unwinds by status and method (RP-2)', () => {
    expect(unwindActions({ status: 'pending', methodCode: 'cheque' })).toEqual(['bounce', 'void']);
    expect(unwindActions({ status: 'cleared', methodCode: 'cheque' })).toEqual(['bounce', 'refund', 'void']);
    expect(unwindActions({ status: 'cleared', methodCode: 'cash' })).toEqual(['refund', 'void']);
    expect(unwindActions({ status: 'bounced', methodCode: 'cheque' })).toEqual([]);
    expect(unwindActions({ status: 'voided', methodCode: 'cash' })).toEqual([]);
  });

  it('summarises portal access (PI-1)', () => {
    const now = Date.parse('2026-12-09T12:00:00Z');
    const invitation = (state: 'open' | 'expired' | 'accepted' | 'revoked', expiresAt = '2026-12-10T00:00:00Z') => ({ state, expiresAt }) as never;
    expect(accessState({ membership: { status: 'active', endedAt: null } as never, invitation: null }, now)).toBe('member');
    expect(accessState({ membership: null, invitation: invitation('open') }, now)).toBe('invited');
    expect(accessState({ membership: null, invitation: invitation('open', '2026-12-08T00:00:00Z') }, now)).toBe('expired');
    expect(accessState({ membership: null, invitation: invitation('expired') }, now)).toBe('expired');
    expect(accessState({ membership: { status: 'ended', endedAt: '2026-12-01T00:00:00Z' } as never, invitation: invitation('revoked') }, now)).toBe('ended');
    expect(accessState({ membership: null, invitation: null }, now)).toBe('none');
  });

  it('flags items worse than at move-in, ignoring not applicable (IN-2)', () => {
    expect(worseThanMoveIn('damaged', 'good')).toBe(true);
    expect(worseThanMoveIn('good', 'good')).toBe(false);
    expect(worseThanMoveIn('good', 'fair')).toBe(false);
    expect(worseThanMoveIn('not_applicable', 'good')).toBe(false);
    expect(worseThanMoveIn(null, 'good')).toBe(false);
  });
});
