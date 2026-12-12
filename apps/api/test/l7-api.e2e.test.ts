import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createWorker } from '../src/worker/create-worker.js';
import { JOBS } from '../src/worker/worker.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
let counter = 0;
const nextPhone = () => `024${String(8100000 + counter++).padStart(7, '0')}`;
const ghs = (amount: string) => ({ amount, currency: 'GHS' });
const qar = (amount: string) => ({ amount, currency: 'QAR' });
const AS_OF = '2026-08-04';
const companyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date());
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Phase 7 milestone L7: the rent dashboard (RD-1; Phase 3 design 06 §6). Each
 * panel in the member's rent.view scope and per currency, the as-of date, the
 * office filter, and every figure equal to the list its link opens. Also the
 * LS-1 arrears line and the lease filters behind the dashboard's links, the
 * receipts office filter, and agreements covering a unit (L6-R3).
 */
describe('L7: rent dashboard and the lists behind it', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  let officeB: string;
  let account: string;
  let qarAccount: string;
  const tokens: Record<string, string> = {};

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
  const dashboard = async (who: string, query = `asOf=${AS_OF}`) => (await as(who).get(`/api/v1/dashboards/rent?${query}`).expect(200)).body as Body;
  const count = async (who: string, path: string) => {
    const body = (await as(who).get(path).expect(200)).body as Body;
    expect(body.page.nextCursor).toBeNull();
    return body.data.length as number;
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

  /** An active monthly lease due on the 1st, all periods charged at activation. */
  async function lease(options: { officeId: string; start: string; end: string; rent: { amount: string; currency: string }; deposit?: { amount: string; currency: string } }) {
    const landlord = await contact();
    const tenant = await contact(`Tenant ${randomUUID().slice(0, 6)}`);
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'villa').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Dashboard Villa ${counter}`, propertyTypeId: typeId, officeId: options.officeId, createWholePropertyUnit: true,
        address: { countryCode: 'GH', addressLine1: `${counter++} Dashboard Road`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const unitId = (await fx.db.selectFrom('units').select('id').where('propertyId', '=', property.body.id).executeTakeFirstOrThrow()).id;
    await fx.db.insertInto('propertyOwnerships').values({ companyId: company.companyId, propertyId: property.body.id, ownerContactId: landlord.id, effectiveFrom: '2020-01-01', ownershipType: 'legal_owner' }).execute();
    const created = await as('owner').post('/api/v1/leases', {
      unitId, leaseType: 'fixed_term', startDate: options.start, endDate: options.end, rent: options.rent, rentFrequency: 'monthly', rentDueDay: 1, advancePeriods: 1,
      ...(options.deposit ? { deposit: options.deposit } : {}),
      parties: [{ contactId: tenant.id, partyRole: 'tenant', isPrimary: true }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await leaseAct(created.body.id, 'send-for-signature');
    await leaseAct(created.body.id, 'activate', { signedOn: options.start });
    return { id: created.body.id as string, tenantId: tenant.id, unitId, propertyId: property.body.id as string };
  }

  let leaseA: Awaited<ReturnType<typeof lease>>;
  let leaseB: Awaited<ReturnType<typeof lease>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = (await fx.office(company.companyId, `L7D${counter++}`)).id;
    const pm = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] });
    const agent = await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] });
    const accountant = await fx.member(company.companyId, { roleKey: 'accountant' });
    const now = Math.floor(Date.now() / 1000);
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['pm', pm.userId, company.companyId],
      ['agent', agent.userId, company.companyId],
      ['accountant', accountant.userId, company.companyId],
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `l7-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `l7-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    account = (await fx.db.insertInto('bankAccounts').values({ companyId: company.companyId, name: 'Client account', accountPurpose: 'client_money', countryCode: 'GH', currencyCode: 'GHS' }).returning('id').executeTakeFirstOrThrow()).id;
    qarAccount = (await fx.db.insertInto('bankAccounts').values({ companyId: company.companyId, name: 'QAR account', accountPurpose: 'client_money', countryCode: 'GH', currencyCode: 'QAR' }).returning('id').executeTakeFirstOrThrow()).id;
    await as('owner').put('/api/v1/settings/lettings', { chargeLeadDays: 14, requireSignedLease: false }).expect(200);

    // A (office A, GHS): June to August, nothing paid; a key fee due on 7 August; ends 31 August, no decision.
    leaseA = await lease({ officeId: company.officeId, start: '2026-06-01', end: '2026-08-31', rent: ghs('3000.00'), deposit: ghs('3000.00') });
    const fee = await as('owner').post(`/api/v1/leases/${leaseA.id}/charges`, { chargeType: 'fee', description: 'Key fee', dueDate: '2026-08-07', amount: ghs('500.00'), when: 'post' });
    expect(fee.status, JSON.stringify(fee.body)).toBe(201);
    // A's deposit, to be protected by 10 August; an arrears action whose next step was due on 1 August.
    const registered = await as('owner').put(`/api/v1/leases/${leaseA.id}/deposit`, { holderType: 'agent', holdingAccountId: account, protectionDeadline: '2026-08-10' });
    expect(registered.status, JSON.stringify(registered.body)).toBe(200);
    await as('owner').post(`/api/v1/leases/${leaseA.id}/arrears-actions`, { actionCode: 'call', actionDate: '2026-07-20', nextActionDate: '2026-08-01' }).expect(201);
    // A receipt of 1,000 not allocated, and a cheque post-dated to two days from today.
    await as('owner').post('/api/v1/payments', { payerContactId: leaseA.tenantId, leaseId: leaseA.id, bankAccountId: account, methodCode: 'cash', amount: ghs('1000.00'), receivedOn: '2026-08-02' }).expect(201);
    await as('owner')
      .post('/api/v1/payments', { payerContactId: leaseA.tenantId, leaseId: leaseA.id, bankAccountId: account, methodCode: 'cheque', amount: ghs('3000.00'), receivedOn: '2026-08-01', instrumentNumber: '000777', instrumentDate: addDays(companyToday(), 2), instrumentBank: 'Test Bank' })
      .expect(201);

    // B (office B, QAR): from August, ends 31 October; a rent review on 15 September.
    leaseB = await lease({ officeId: officeB, start: '2026-08-01', end: '2026-10-31', rent: qar('8000.00') });
    await as('owner').post(`/api/v1/leases/${leaseB.id}/rent-reviews`, { reviewDate: '2026-09-15', method: 'negotiated' }).expect(201);
    await as('owner').post('/api/v1/payments', { payerContactId: leaseB.tenantId, leaseId: leaseB.id, bankAccountId: qarAccount, methodCode: 'bank_transfer', amount: qar('2000.00'), receivedOn: '2026-08-03' }).expect(201);
  });

  afterAll(async () => {
    await fx.close();
    await t.close();
  });

  describe('rent dashboard (RD-1)', () => {
    it('answers every panel as of a date, per currency, never summed across currencies', async () => {
      const body = await dashboard('owner');
      expect(body).toMatchObject({ asOf: AS_OF, timezone: 'Africa/Accra', office: null });
      // A: June rent and the deposit 64 days, July 34, August 3 days past due; B: August 3 days (QAR).
      expect(body.arrears).toEqual([
        {
          currency: 'GHS', leases: 1, outstanding: ghs('12000.00'),
          days1To30: { amount: ghs('3000.00'), leases: 1 }, days31To60: { amount: ghs('3000.00'), leases: 1 },
          days61To90: { amount: ghs('6000.00'), leases: 1 }, daysOver90: { amount: ghs('0.00'), leases: 0 },
        },
        {
          currency: 'QAR', leases: 1, outstanding: qar('8000.00'),
          days1To30: { amount: qar('8000.00'), leases: 1 }, days31To60: { amount: qar('0.00'), leases: 0 },
          days61To90: { amount: qar('0.00'), leases: 0 }, daysOver90: { amount: qar('0.00'), leases: 0 },
        },
      ]);
      expect(body.dueNext7Days).toEqual({ from: AS_OF, to: '2026-08-10', currencies: [{ currency: 'GHS', charges: 1, amount: ghs('500.00') }] });
      expect(body.leasesEnding).toEqual({ from: AS_OF, to30: '2026-09-03', to60: '2026-10-03', to90: '2026-11-02', within30: 1, within30NoDecision: 1, within31To60: 0, within61To90: 1 });
      // The cheque is banked from two days after today: not within three days of 4 August.
      expect(body.chequesToBank).toEqual({ dueBy: '2026-08-07', count: 0 });
      expect(body.depositsToProtect).toEqual({ dueBy: '2026-08-11', count: 1 });
      expect(body.unallocatedReceipts).toEqual([
        { currency: 'GHS', receipts: 1, amount: ghs('1000.00') },
        { currency: 'QAR', receipts: 1, amount: qar('2000.00') },
      ]);
      expect(body.rentReviewsDue).toEqual({ dueBy: '2026-10-03', count: 1 });
      expect(body.arrearsActionsDue).toBe(1);
      expect(Date.parse(body.generatedAt)).not.toBeNaN();
    });

    it('equals, figure by figure, the list each link opens', async () => {
      const body = await dashboard('owner');
      for (const row of body.arrears as Body[]) {
        for (const [cell, bucket] of [['days1To30', '1-30'], ['days31To60', '31-60'], ['days61To90', '61-90'], ['daysOver90', '90%2B']] as const) {
          const list = (await as('owner').get(`/api/v1/arrears?asOf=${AS_OF}&filter[currency]=${row.currency}&filter[owedIn]=${bucket}`).expect(200)).body;
          expect(list.data.length, `${row.currency} ${cell}`).toBe(row[cell].leases);
          expect(list.totals[0]?.[cell] ?? row[cell].amount).toEqual(row[cell].amount);
        }
        const all = (await as('owner').get(`/api/v1/arrears?asOf=${AS_OF}&filter[currency]=${row.currency}`).expect(200)).body;
        expect(all.totals[0]).toMatchObject({ leases: row.leases, outstanding: row.outstanding });
      }
      const due = body.dueNext7Days;
      expect(await count('owner', `/api/v1/rent-charges?filter[status]=posted&filter[dueDate][gte]=${due.from}&filter[dueDate][lte]=${due.to}`)).toBe(1);
      const ending = body.leasesEnding;
      const leases = (range: string, extra = '') => `/api/v1/leases?filter[status]=active,notice_given&${range}${extra}`;
      expect(await count('owner', leases(`filter[endDate][gte]=${ending.from}&filter[endDate][lte]=${ending.to30}`))).toBe(ending.within30);
      expect(await count('owner', leases(`filter[endDate][gte]=${ending.from}&filter[endDate][lte]=${ending.to30}`, '&filter[renewalStatus]=not_due,pending_decision'))).toBe(ending.within30NoDecision);
      expect(await count('owner', leases(`filter[endDate][gte]=2026-09-04&filter[endDate][lte]=${ending.to60}`))).toBe(ending.within31To60);
      expect(await count('owner', leases(`filter[endDate][gte]=2026-10-04&filter[endDate][lte]=${ending.to90}`))).toBe(ending.within61To90);
      expect(await count('owner', `/api/v1/payments?filter[status]=pending&filter[instrumentDate][lte]=${body.chequesToBank.dueBy}`)).toBe(body.chequesToBank.count);
      expect(await count('owner', `/api/v1/leases?filter[depositProtectionDeadline][lte]=${body.depositsToProtect.dueBy}`)).toBe(body.depositsToProtect.count);
      expect(await count('owner', '/api/v1/payments?filter[status]=cleared&filter[unallocated]=true')).toBe(2);
      expect(await count('owner', `/api/v1/leases?filter[rentReviewDate][lte]=${body.rentReviewsDue.dueBy}`)).toBe(body.rentReviewsDue.count);
      expect(await count('owner', `/api/v1/arrears?asOf=${AS_OF}&filter[nextActionDue]=true`)).toBe(body.arrearsActionsDue);
    });

    it('filters by office, keeps to the member\'s scope, and refuses others', async () => {
      const officeOnly = await dashboard('owner', `asOf=${AS_OF}&officeId=${officeB}`);
      expect(officeOnly.office).toMatchObject({ id: officeB });
      expect(officeOnly.arrears.map((row: Body) => row.currency)).toEqual(['QAR']);
      expect(officeOnly.unallocatedReceipts).toEqual([{ currency: 'QAR', receipts: 1, amount: qar('2000.00') }]);
      expect(officeOnly.leasesEnding).toMatchObject({ within30: 0, within61To90: 1 });
      expect(officeOnly.chequesToBank.count).toBe(0);
      expect(officeOnly.depositsToProtect).toBeNull();
      expect(await count('owner', `/api/v1/payments?filter[status]=cleared&filter[unallocated]=true&filter[officeId]=${officeB}`)).toBe(1);

      // The property manager's office is A: B's lease, receipt and review are not counted.
      const pm = await dashboard('pm');
      expect(pm.arrears.map((row: Body) => row.currency)).toEqual(['GHS']);
      expect(pm.unallocatedReceipts.map((row: Body) => row.currency)).toEqual(['GHS']);
      expect(pm.rentReviewsDue.count).toBe(0);
      expect(pm.leasesEnding).toMatchObject({ within30: 1, within61To90: 0 });
      expect((await as('pm').get(`/api/v1/dashboards/rent?officeId=${officeB}`)).status).toBe(422);
      expect((await dashboard('accountant')).arrears).toHaveLength(2);
      await as('agent').get('/api/v1/dashboards/rent').expect(403);

      // Another company sees none of it.
      const elsewhere = await dashboard('otherOwner');
      expect(elsewhere).toMatchObject({ arrears: [], unallocatedReceipts: [], arrearsActionsDue: 0, depositsToProtect: null, chequesToBank: { count: 0 }, rentReviewsDue: { count: 0 } });
      expect(elsewhere.dueNext7Days.currencies).toEqual([]);
      expect((await as('otherOwner').get(`/api/v1/dashboards/rent?officeId=${officeB}`)).status).toBe(422);
    });

    it('defaults to today and refuses future dates, unknown parameters and bad values', async () => {
      const today = await dashboard('owner', '');
      expect(today.asOf).toBe(companyToday());
      expect(today.chequesToBank).toEqual({ dueBy: addDays(today.asOf, 3), count: 1 });
      expect(await count('owner', `/api/v1/payments?filter[status]=pending&filter[instrumentDate][lte]=${today.chequesToBank.dueBy}`)).toBe(1);
      expect((await dashboard('pm', '')).chequesToBank.count).toBe(1);
      expect((await dashboard('owner', `officeId=${officeB}`)).chequesToBank.count).toBe(0);
      // Today, all of A's charges are past due: three months, the deposit and the fee.
      expect(today.arrears.find((row: Body) => row.currency === 'GHS').outstanding).toEqual(ghs('12500.00'));
      const codes = async (query: string) => ((await as('owner').get(`/api/v1/dashboards/rent?${query}`).expect(422)).body.errors as Body[]).map((e) => `${e.field}:${e.code}`);
      expect(await codes('asOf=2999-01-01')).toEqual(['asOf:range']);
      expect(await codes('asOf=2026-02-30')).toEqual(['asOf:invalid']);
      expect(await codes('asOf=yesterday')).toEqual(['asOf:invalid']);
      expect(await codes('officeId=nope')).toEqual(['officeId:invalid']);
      expect(await codes(`officeId=${randomUUID()}`)).toEqual(['officeId:out-of-scope']);
      expect(await codes('days=7')).toEqual(['days:unknown-parameter']);
    });

    it('reproduces past arrears after a later waiver, and shows deposits only where a deadline is known', async () => {
      const before = await dashboard('owner');
      const june = (await as('owner').get(`/api/v1/rent-charges?filter[leaseId]=${leaseA.id}&filter[chargeType]=rent&filter[dueDate][lte]=2026-06-30`).expect(200)).body.data[0];
      await as('owner').action(`/api/v1/rent-charges/${june.id}/waive`, june.version, { reason: 'Goodwill' }).expect(200);
      expect((await dashboard('owner')).arrears).toEqual(before.arrears);
      const now = await dashboard('owner', '');
      expect(now.arrears.find((row: Body) => row.currency === 'GHS').outstanding).toEqual(ghs('9500.00'));
      // Without a protection deadline anywhere in scope the panel is not shown (P7-D11).
      expect((await dashboard('owner', `asOf=${AS_OF}&officeId=${officeB}`)).depositsToProtect).toBeNull();
    });
  });

  describe('lists behind the dashboard and LS-1', () => {
    it('shows the arrears line on the lease register to rent.view holders only', async () => {
      const owner = (await as('owner').get(`/api/v1/leases?filter[unitId]=${leaseA.unitId},${leaseB.unitId}&sort=startDate`).expect(200)).body.data as Body[];
      expect(owner.map((row) => row.id)).toEqual([leaseA.id, leaseB.id]);
      expect(owner[0]!.arrears).toEqual([{ currency: 'GHS', outstanding: ghs('9500.00'), daysPastDue: expect.any(Number) }]);
      expect(owner[1]!.arrears).toEqual([{ currency: 'QAR', outstanding: qar('24000.00'), daysPastDue: expect.any(Number) }]);
      const agent = (await as('agent').get('/api/v1/leases').expect(200)).body.data as Body[];
      expect(agent.every((row) => row.arrears === null)).toBe(true);
    });

    it('filters leases by rent review and deposit protection dates', async () => {
      expect((await as('owner').get('/api/v1/leases?filter[rentReviewDate][gte]=2026-09-01&filter[rentReviewDate][lte]=2026-09-30').expect(200)).body.data.map((row: Body) => row.id)).toEqual([leaseB.id]);
      expect((await as('owner').get('/api/v1/leases?filter[rentReviewDate][lte]=2026-09-14').expect(200)).body.data).toEqual([]);
      expect((await as('owner').get('/api/v1/leases?filter[depositProtectionDeadline][lte]=2026-08-10').expect(200)).body.data.map((row: Body) => row.id)).toEqual([leaseA.id]);
      expect((await as('owner').get('/api/v1/leases?filter[depositProtectionDeadline][lte]=2026-08-09').expect(200)).body.data).toEqual([]);
      await as('owner').get('/api/v1/leases?filter[rentReviewDate][lte]=soon').expect(422);
    });

    it('lists the agreements covering a unit: its own and its whole property\'s (L6-R3)', async () => {
      const landlord = await contact();
      const make = async (unitId: string | null) => {
        const res = await as('owner').post('/api/v1/management-agreements', {
          propertyId: leaseA.propertyId, ...(unitId ? { unitId } : {}), landlordContactId: landlord.id, serviceLevel: 'rent_collection',
          currencyCode: 'GHS', feeBasis: 'percent_of_rent_collected', feePercent: 8, startDate: '2026-01-01',
        });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        return res.body.id as string;
      };
      const whole = await make(null);
      const own = await make(leaseA.unitId);
      const listed = (await as('owner').get(`/api/v1/management-agreements?filter[unitId]=${leaseA.unitId}`).expect(200)).body.data.map((row: Body) => row.id);
      expect(listed.sort()).toEqual([whole, own].sort());
      expect((await as('owner').get(`/api/v1/management-agreements?filter[unitId]=${leaseB.unitId}`).expect(200)).body.data).toEqual([]);
    });
  });

  describe('daily jobs by local day (L2-R1, L3-R3, L4-R5, L5-R4)', () => {
    it('enqueues the daily lettings jobs once per local day of each property time zone', async () => {
      // B's property moves to Doha (UTC+3): at 22:00 UTC on 4 August it is already 5 August there.
      await fx.db.updateTable('properties').set({ timezone: 'Asia/Qatar' }).where('id', '=', leaseB.propertyId).execute();
      const { worker, close } = createWorker(t.config, silent, { scheduleEveryMs: 60_000 });
      try {
        const keys = async () => (await fx.db.selectFrom('scheduledJobs').select('idempotencyKey').where('companyId', '=', company.companyId).where('jobType', '=', JOBS.rentSchedule).orderBy('idempotencyKey').execute()).map((row) => row.idempotencyKey);
        await worker.schedule(new Date('2026-08-04T22:00:00Z'));
        expect(await keys()).toEqual([`${JOBS.rentSchedule}:Africa/Accra:2026-08-04`, `${JOBS.rentSchedule}:Asia/Qatar:2026-08-05`]);
        // An hour later nothing new is due anywhere; at 00:30 UTC Accra's day has turned.
        await worker.schedule(new Date('2026-08-04T23:00:00Z'));
        expect(await keys()).toHaveLength(2);
        await worker.schedule(new Date('2026-08-05T00:30:00Z'));
        expect(await keys()).toEqual([`${JOBS.rentSchedule}:Africa/Accra:2026-08-04`, `${JOBS.rentSchedule}:Africa/Accra:2026-08-05`, `${JOBS.rentSchedule}:Asia/Qatar:2026-08-05`]);
      } finally {
        await fx.db.deleteFrom('scheduledJobs').where('companyId', '=', company.companyId).execute();
        await close();
      }
    });
  });
});
