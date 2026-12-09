import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8100000 + counter++).padStart(7, '0')}`;
const ghs = (amount: string) => ({ amount, currency: 'GHS' });

/**
 * Phase 7 milestone L6, the API the screens needed: the bank accounts to
 * choose from (RP-2, RP-3, DP-1, ST-2; masked, scoped, no management), the
 * ledger entries' parts so screens word them in their own language (RL-1,
 * PT-3), and the ledger CSV through the export pipeline (L2-D11: purpose,
 * lease.export, audit, requester-only download).
 */
describe('L6: bank accounts, ledger entry parts and the ledger export', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  let officeB: { id: string };
  const tokens: Record<string, string> = {};
  const accounts: Record<string, string> = {};

  const as = (who: string) => {
    const companyId = who === 'otherOwner' ? other.companyId : company.companyId;
    const auth = <T extends { auth: (token: string, options: { type: 'bearer' }) => T; set: (name: string, value: string) => T }>(req: T) =>
      req.auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyId);
    return {
      get: (path: string) => auth(t.http.get(path)),
      post: (path: string, body: object = {}) => auth(t.http.post(path)).send(body),
      put: (path: string, body: object) => auth(t.http.put(path)).send(body),
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  async function contact(name = `Party ${randomUUID().slice(0, 6)}`) {
    const res = await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  async function leaseAct(id: string, action: string, body: object = {}) {
    const current = (await as('owner').get(`/api/v1/leases/${id}`).expect(200)).body;
    const res = await as('owner').action(`/api/v1/leases/${id}/${action}`, current.version, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }

  /** June to August 2026 at GHS 3,000 a month, all charged on activation. */
  async function pastLease() {
    const tenant = await contact(`Tenant ${randomUUID().slice(0, 6)}`);
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'villa').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `L6 Villa ${counter}`, propertyTypeId: typeId, officeId: company.officeId, createWholePropertyUnit: true,
        address: { countryCode: 'GH', addressLine1: `${counter++} L6 Road`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const unitId = (await fx.db.selectFrom('units').select('id').where('propertyId', '=', property.body.id).executeTakeFirstOrThrow()).id;
    const landlord = await contact();
    await fx.db.insertInto('propertyOwnerships').values({ companyId: company.companyId, propertyId: property.body.id, ownerContactId: landlord.id, effectiveFrom: '2020-01-01', ownershipType: 'legal_owner' }).execute();
    const created = await as('owner').post('/api/v1/leases', {
      unitId, leaseType: 'fixed_term', startDate: '2026-06-01', endDate: '2026-08-31', rent: ghs('3000.00'), rentFrequency: 'monthly', rentDueDay: 1, advancePeriods: 1,
      parties: [{ contactId: tenant.id, partyRole: 'tenant', isPrimary: true }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await leaseAct(created.body.id, 'send-for-signature');
    await leaseAct(created.body.id, 'activate', { signedOn: '2026-05-20' });
    return { id: created.body.id as string, tenantId: tenant.id, propertyId: property.body.id as string, landlordId: landlord.id };
  }

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = await fx.office(company.companyId, `L6B${counter++}`);
    const pm = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] });
    const pmB = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [officeB.id] });
    const agent = await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] });
    const accountant = await fx.member(company.companyId, { roleKey: 'accountant' });
    const now = Math.floor(Date.now() / 1000);
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['pm', pm.userId, company.companyId],
      ['pmB', pmB.userId, company.companyId],
      ['agent', agent.userId, company.companyId],
      ['accountant', accountant.userId, company.companyId],
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `l6-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `l6-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    const insert = async (key: string, values: Body) =>
      (accounts[key] = (await fx.db.insertInto('bankAccounts').values({ countryCode: 'GH', currencyCode: 'GHS', ...values } as never).returning('id').executeTakeFirstOrThrow()).id);
    await insert('client', { companyId: company.companyId, name: 'Client account GHS', accountPurpose: 'client_money', last4: '4471' });
    await insert('deposit', { companyId: company.companyId, name: 'Deposit account', accountPurpose: 'deposit_holding', officeId: company.officeId });
    await insert('officeB', { companyId: company.companyId, name: 'Office B account', accountPurpose: 'client_money', officeId: officeB.id });
    await insert('closed', { companyId: company.companyId, name: 'Closed account', accountPurpose: 'client_money', isActive: false });
    await insert('other', { companyId: other.companyId, name: 'Other company account', accountPurpose: 'client_money' });
    await as('owner').put('/api/v1/settings/lettings', { chargeLeadDays: 14, requireSignedLease: false }).expect(200);
  });

  afterAll(async () => {
    await fx.close();
    await t.close();
  });

  describe('bank accounts to choose from', () => {
    it('lists active accounts masked, by purpose, within the member scope', async () => {
      const all = (await as('owner').get('/api/v1/bank-accounts').expect(200)).body.data as Body[];
      expect(all.map((a) => a.name)).toEqual(['Client account GHS', 'Deposit account', 'Office B account']);
      expect(all[0]).toEqual({
        id: accounts['client'], name: 'Client account GHS', purpose: 'client_money', accountType: 'bank', providerName: null, currency: 'GHS', countryCode: 'GH', last4: '4471', office: null,
      });
      expect(JSON.stringify(all)).not.toMatch(/accountNumber|openingBalance/);
      const deposits = (await as('owner').get('/api/v1/bank-accounts?filter[purpose]=deposit_holding').expect(200)).body.data as Body[];
      expect(deposits.map((a) => a.id)).toEqual([accounts['deposit']]);
      expect(deposits[0]!.office).toEqual({ id: company.officeId, name: expect.any(String) });
      // Office scope: company-wide accounts and the member's own offices.
      expect(((await as('pm').get('/api/v1/bank-accounts').expect(200)).body.data as Body[]).map((a) => a.id)).toEqual([accounts['client'], accounts['deposit']]);
      expect(((await as('pmB').get('/api/v1/bank-accounts').expect(200)).body.data as Body[]).map((a) => a.id)).toEqual([accounts['client'], accounts['officeB']]);
      expect(((await as('accountant').get('/api/v1/bank-accounts').expect(200)).body.data as Body[])).toHaveLength(3);
      expect(((await as('otherOwner').get('/api/v1/bank-accounts').expect(200)).body.data as Body[]).map((a) => a.id)).toEqual([accounts['other']]);
    });

    it('refuses members without rent.view and an unknown purpose', async () => {
      await as('agent').get('/api/v1/bank-accounts').expect(403);
      const bad = await as('owner').get('/api/v1/bank-accounts?filter[purpose]=savings').expect(422);
      expect(bad.body.errors[0]).toMatchObject({ field: 'filter[purpose]', code: 'invalid' });
      await as('owner').get('/api/v1/bank-accounts?filter[purpose]=client_money&filter[purpose]=operating').expect(422);
    });
  });

  describe('ledger entries and the ledger export', () => {
    let lease: Awaited<ReturnType<typeof pastLease>>;

    it('gives each entry its parts: the charge, the receipt and its status, the adjustment reason', async () => {
      lease = await pastLease();
      const june = (await as('owner').get(`/api/v1/rent-charges?filter[leaseId]=${lease.id}`).expect(200)).body.data.find((c: Body) => c.dueDate === '2026-06-01');
      const paid = await as('accountant').post('/api/v1/payments', { payerContactId: lease.tenantId, leaseId: lease.id, bankAccountId: accounts['client'], methodCode: 'cash', amount: ghs('1000.00'), receivedOn: '2026-08-05' }).expect(201);
      await as('accountant').post(`/api/v1/payments/${paid.body.id}/allocations`, { allocatedOn: '2026-08-05', lines: [{ rentChargeId: june.id, amount: ghs('1000.00') }] }).expect(201);
      await as('owner').post(`/api/v1/rent-charges/${june.id}/adjustments`, { direction: 'credit', amount: ghs('200.00'), adjustedOn: '2026-08-06', reason: 'Agreed reduction', approvedBy: company.ownerMembershipId }).expect(201);
      const current = (await as('accountant').get(`/api/v1/payments/${paid.body.id}`).expect(200)).body;
      await as('accountant').action(`/api/v1/payments/${paid.body.id}/void`, current.version, { reason: 'Entered against the wrong lease', on: '2026-08-07' }).expect(200);

      const ledger = (await as('pm').get(`/api/v1/leases/${lease.id}/ledger?asOf=2026-08-31`).expect(200)).body;
      const byKind = (kind: string) => ledger.entries.filter((e: Body) => e.kind === kind);
      expect(byKind('charge')[0]).toMatchObject({ chargeDescription: null, reason: null, paymentStatus: null, paymentReference: null });
      expect(byKind('payment')[0]).toMatchObject({ chargeDescription: june.description, paymentReference: paid.body.reference, paymentStatus: 'voided', reason: null, paid: ghs('1000.00') });
      expect(byKind('reversal')[0]).toMatchObject({ chargeDescription: june.description, paymentReference: paid.body.reference, paymentStatus: 'voided', paid: ghs('-1000.00') });
      expect(byKind('adjustment')[0]).toMatchObject({ chargeDescription: june.description, reason: 'Agreed reduction', paymentReference: null, adjustment: ghs('-200.00') });
    });

    it('exports the ledger as CSV with a purpose, audited, for lease.export holders in scope only', async () => {
      const short = await as('owner').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'no' }).expect(422);
      expect(short.body.errors[0]).toMatchObject({ field: 'purpose' });
      await as('owner').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'Statement for the landlord', asOf: '31/08/2026' }).expect(422);
      // The accountant reads rent but may not export leases; another office does not find the lease.
      await as('accountant').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'Statement for the landlord' }).expect(403);
      await as('pmB').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'Statement for the landlord' }).expect(404);
      await as('otherOwner').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'Statement for the landlord' }).expect(404);

      const res = await as('pm').post(`/api/v1/leases/${lease.id}/ledger/exports`, { purpose: 'Statement for the landlord', asOf: '2026-08-31' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.headers['location']).toBe(`/api/v1/exports/${res.body.id}`);
      expect(res.body).toMatchObject({ exportType: 'lease_ledger', format: 'csv', status: 'completed', rowCount: 6, canDownload: true });
      expect(res.body.parameters).toMatchObject({ purpose: 'Statement for the landlord', leaseId: lease.id, asOf: '2026-08-31' });
      const audit = await fx.db.selectFrom('auditLogs').select(['action', 'metadata']).where('entityId', '=', lease.id).where('action', '=', 'lease.ledger_exported').execute();
      expect(audit).toHaveLength(1);
      expect(audit[0]!.metadata).toMatchObject({ exportId: res.body.id, rows: 6, asOf: '2026-08-31' });

      const link = (await as('pm').post(`/api/v1/exports/${res.body.id}/download`).expect(200)).body;
      const csv = await (await fetch(link.url)).text();
      const lines = csv.trim().split(/\r?\n/);
      expect(lines[0]).toBe('date,entry,description,receipt,receipt_status,charge,paid,adjustment,balance,currency,counted');
      expect(lines).toHaveLength(7);
      expect(csv).toContain('Agreed reduction');
      // Payer names are not in the file.
      expect(csv).not.toMatch(/Tenant [0-9a-f]{6}/);
      // Only the requester downloads it.
      await as('owner').post(`/api/v1/exports/${res.body.id}/download`).expect(403);
    });
  });
  describe('contact rent balance (X-C3)', () => {
    it('sums the ledgers of the leases the contact is liable for, per currency, within the member scope', async () => {
      const first = await pastLease();
      const june = (await as('owner').get(`/api/v1/rent-charges?filter[leaseId]=${first.id}`).expect(200)).body.data.find((c: Body) => c.dueDate === '2026-06-01');
      const paid = await as('accountant').post('/api/v1/payments', { payerContactId: first.tenantId, leaseId: first.id, bankAccountId: accounts['client'], methodCode: 'cash', amount: ghs('1000.00'), receivedOn: '2026-08-05' }).expect(201);
      await as('accountant').post(`/api/v1/payments/${paid.body.id}/allocations`, { allocatedOn: '2026-08-05', lines: [{ rentChargeId: june.id, amount: ghs('1000.00') }] }).expect(201);
      await as('owner').post(`/api/v1/rent-charges/${june.id}/adjustments`, { direction: 'credit', amount: ghs('200.00'), adjustedOn: '2026-08-06', reason: 'Agreed reduction', approvedBy: company.ownerMembershipId }).expect(201);
      // The tenant also guarantees a second lease; an occupant of it owes nothing.
      const second = await pastLease();
      const occupant = await contact();
      await fx.db.insertInto('leaseParties').values([
        { companyId: company.companyId, leaseId: second.id, contactId: first.tenantId, partyRole: 'guarantor' },
        { companyId: company.companyId, leaseId: second.id, contactId: occupant.id, partyRole: 'occupant' },
      ]).execute();
      await fx.db.updateTable('contacts').set({ officeId: company.officeId }).where('id', 'in', [first.tenantId, occupant.id]).execute();

      const ledger = async (id: string) => ((await as('owner').get(`/api/v1/leases/${id}/ledger`).expect(200)).body.entries as Body[]).at(-1)!.balance as { amount: string };
      expect(await ledger(first.id)).toEqual(ghs('7800.00'));
      expect(await ledger(second.id)).toEqual(ghs('9000.00'));

      const res = (await as('pm').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(200)).body;
      expect(res).toEqual({ contactId: first.tenantId, balances: [{ currency: 'GHS', balance: ghs('16800.00'), leases: 2 }] });
      expect((await as('accountant').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(200)).body.balances).toEqual(res.balances);
      expect((await as('owner').get(`/api/v1/contacts/${occupant.id}/rent-balance`).expect(200)).body.balances).toEqual([]);
      // A landlord is not liable for rent.
      expect((await as('owner').get(`/api/v1/contacts/${first.landlordId}/rent-balance`).expect(200)).body.balances).toEqual([]);

      // Contact scope: another office does not find the contact; with the contact in its office, the leases stay outside its rent scope.
      await as('pmB').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(404);
      await fx.db.updateTable('contacts').set({ officeId: officeB.id }).where('id', '=', first.tenantId).execute();
      expect((await as('pmB').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(200)).body.balances).toEqual([]);
      await as('agent').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(403);
      await as('otherOwner').get(`/api/v1/contacts/${first.tenantId}/rent-balance`).expect(404);
      await as('owner').get(`/api/v1/contacts/${randomUUID()}/rent-balance`).expect(404);
      await as('owner').get('/api/v1/contacts/not-a-uuid/rent-balance').expect(404);
    });
  });

  describe('history of leases and agreements (MA-2, LS-3)', () => {
    it('reads the audit trail newest first, in scope only', async () => {
      const lease = await pastLease();
      const history = (await as('pm').get(`/api/v1/leases/${lease.id}/history`).expect(200)).body;
      expect((history.data as Body[]).map((entry) => entry.action)).toEqual(['lease.activated', 'lease.sent_for_signature', 'lease.created']);
      expect(history.data[0].actorName).toBeTruthy();
      const first = (await as('pm').get(`/api/v1/leases/${lease.id}/history?limit=1`).expect(200)).body;
      expect(first.data).toHaveLength(1);
      const next = (await as('pm').get(`/api/v1/leases/${lease.id}/history?limit=1&cursor=${encodeURIComponent(first.page.nextCursor as string)}`).expect(200)).body;
      expect(next.data[0].action).toBe('lease.sent_for_signature');
      await as('pmB').get(`/api/v1/leases/${lease.id}/history`).expect(404);
      await as('otherOwner').get(`/api/v1/leases/${lease.id}/history`).expect(404);
      await as('owner').get('/api/v1/leases/not-a-uuid/history').expect(404);

      const agreement = await as('owner').post('/api/v1/management-agreements', {
        landlordContactId: lease.landlordId, propertyId: lease.propertyId, serviceLevel: 'rent_collection', currencyCode: 'GHS', feeBasis: 'percent_of_rent_collected', feePercent: 8, startDate: '2026-12-01',
      });
      expect(agreement.status, JSON.stringify(agreement.body)).toBe(201);
      const trail = (await as('pm').get(`/api/v1/management-agreements/${agreement.body.id}/history`).expect(200)).body;
      expect((trail.data as Body[]).map((entry) => entry.action)).toEqual(['management_agreement.created']);
      await as('pmB').get(`/api/v1/management-agreements/${agreement.body.id}/history`).expect(404);
      await as('otherOwner').get(`/api/v1/management-agreements/${agreement.body.id}/history`).expect(404);
      await as('agent').get(`/api/v1/management-agreements/${agreement.body.id}/history`).expect(403);
    });
  });
});
