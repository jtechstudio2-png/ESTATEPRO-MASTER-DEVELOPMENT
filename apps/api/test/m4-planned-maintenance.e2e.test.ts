import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createWorker } from '../src/worker/create-worker.js';
import type { Worker } from '../src/worker/worker.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8600000 + counter++).padStart(7, '0')}`;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
/** Dates in Africa/Accra (UTC all year), the fixtures' property time zone. */
const isoDate = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

/**
 * Phase 8 milestone M4: planned-maintenance schedules (PM-1, PM-2; P8-D12),
 * the daily job raising each due date's work order once (W8-S5), with the
 * schedule's priority and insured supplier, catching up and moving on; and
 * the SLA job recording breaches once (P8-D5) with the breach flag on lists.
 */
describe('M4: planned maintenance and SLA breaches', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  let officeB: string;
  let worker: Worker;
  let closeWorker: () => Promise<void>;
  const tokens: Record<string, string> = {};
  const members: Record<string, string> = {};

  const as = (who: string) => {
    const companyId = who === 'otherOwner' ? other.companyId : company.companyId;
    const auth = <T extends { auth: (token: string, options: { type: 'bearer' }) => T; set: (name: string, value: string) => T }>(req: T) =>
      req.auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyId);
    return {
      get: (path: string) => auth(t.http.get(path)),
      post: (path: string, body: object = {}) => auth(t.http.post(path)).send(body),
      patch: (path: string, version: number, body: object) => auth(t.http.patch(path)).set('If-Match', `"${version}"`).send(body),
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  async function contact(name: string) {
    const res = await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  async function supplier(insuredUntil: string | null) {
    const id = await contact(`Supplier ${randomUUID().slice(0, 6)}`);
    await fx.db.insertInto('contactRelationships').values({ companyId: company.companyId, contactId: id, relationshipType: 'supplier', status: 'active' }).execute();
    if (insuredUntil) {
      const doc = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: 'Insurance', documentTypeCode: 'insurance', category: 'compliance', expiresOn: insuredUntil }).returning('id').executeTakeFirstOrThrow();
      const version = await fx.db
        .insertInto('documentVersions')
        .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'policy.pdf', mimeType: 'application/pdf', sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: 'clean', scannedAt: new Date() })
        .returning('id')
        .executeTakeFirstOrThrow();
      await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
      await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType: 'contact', entityId: id }).execute();
    }
    return id;
  }

  /** A property with two flats in an office; flat 1 let. */
  async function block(officeId: string) {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Planned Court ${counter}`, propertyTypeId: typeId, officeId,
        address: { countryCode: 'GH', addressLine1: `${counter++} Service Lane`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const units: string[] = [];
    for (const label of ['Flat 1', 'Flat 2']) units.push((await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: label, unitTypeId: flatType }).expect(201)).body.id);
    const lease = await fx.db
      .insertInto('leases')
      .values({ companyId: company.companyId, reference: `LSE-M4-${fx.uniqueSuffix()}`, unitId: units[0]!, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2026-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { propertyId: property.body.id as string, flat1: units[0]!, flat2: units[1]!, leaseId: lease.id };
  }

  async function schedule(body: Body, who = 'pm', expected = 201) {
    const res = await as(who).post('/api/v1/planned-maintenance', { propertyId: a.propertyId, title: 'Generator service', categoryCode: 'electrical', frequency: 'monthly', interval: 6, startsOn: isoDate(30), ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(expected);
    return res.body as Body;
  }
  const raisedFor = (scheduleId: string) =>
    fx.db.selectFrom('maintenanceRequests').select(['id', 'reference', 'status', 'source', 'priorityCode', 'unitId', 'leaseId', 'triagedAt', 'plannedDueOn']).where('plannedMaintenanceId', '=', scheduleId).orderBy('plannedDueOn').execute();
  const auditActions = async (entityId: string) =>
    (await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', entityId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.action);
  const outbox = async (aggregateId: string) =>
    (await fx.db.selectFrom('outboxEvents').select(['eventType', 'payload']).where('aggregateId', '=', aggregateId).orderBy('occurredAt').orderBy('entryNo').execute());

  let a: Awaited<ReturnType<typeof block>>;
  let b: Awaited<ReturnType<typeof block>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = (await fx.office(company.companyId, `M4B${counter++}`)).id;
    ({ worker, close: closeWorker } = createWorker(t.config, silent, { scheduleEveryMs: 0, jobTypes: ['maintenance.planned', 'maintenance.sla_breaches'] }));
    const now = Math.floor(Date.now() / 1000);
    const people = {
      pm: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] }),
      pmB: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [officeB] }),
      agent: await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] }),
      accountant: await fx.member(company.companyId, { roleKey: 'accountant' }),
      tech: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
    };
    for (const [name, member] of Object.entries(people)) members[name] = member.membershipId;
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ...Object.entries(people).map(([name, member]) => [name, member.userId, company.companyId] as const),
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m4-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m4-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    a = await block(company.officeId);
    b = await block(officeB);
  });

  afterAll(async () => {
    await closeWorker?.();
    await fx?.close();
    await t?.close();
  });

  describe('schedules (PM-1, PM-2)', () => {
    it('plans recurring work with a preview of the next due dates, audited', async () => {
      const startsOn = isoDate(40);
      const created = await schedule({ unitId: a.flat1, title: 'Gas safety check', categoryCode: 'plumbing', frequency: 'yearly', interval: 1, startsOn, leadTimeDays: 30, description: 'Annual inspection by a registered engineer' });
      expect(created).toMatchObject({
        title: 'Gas safety check', unit: { id: a.flat1 }, frequency: 'yearly', interval: 1, startsOn, nextDueOn: startsOn, leadTimeDays: 30, priorityCode: 'planned', isActive: true, canManage: true, lastWorkOrder: null,
      });
      expect(created.raisesOn).toBe(isoDate(10));
      expect(created.upcoming).toHaveLength(3);
      expect(created.upcoming[1]).toBe(`${Number(startsOn.slice(0, 4)) + 1}${startsOn.slice(4)}`);
      expect(await auditActions(created.id)).toContain('planned_maintenance.created');
      const preview = (await as('pm').get(`/api/v1/planned-maintenance/preview?frequency=monthly&interval=1&startsOn=2027-01-31&propertyId=${a.propertyId}`).expect(200)).body;
      expect(preview.dates[0] >= isoDate(0)).toBe(true);
      expect((await as('pm').get('/api/v1/planned-maintenance/preview?frequency=daily&interval=1&startsOn=2027-01-31')).status).toBe(422);
    });

    it('refuses a past start, too long an interval, another property\'s unit, an unknown category or priority, and a non-supplier', async () => {
      const cases: Array<[Body, string]> = [
        [{ startsOn: isoDate(-1) }, 'startsOn'],
        [{ startsOn: '2027-02-30' }, 'startsOn'],
        [{ frequency: 'weekly', interval: 60 }, 'interval'],
        [{ unitId: b.flat1 }, 'unitId'],
        [{ categoryCode: 'unicorns' }, 'categoryCode'],
        [{ priorityCode: 'whenever' }, 'priorityCode'],
        [{ supplierContactId: await contact('Not a supplier') }, 'supplierContactId'],
      ];
      for (const [body, field] of cases) {
        const res = await as('pm').post('/api/v1/planned-maintenance', { propertyId: a.propertyId, title: 'x', categoryCode: 'electrical', frequency: 'monthly', interval: 1, startsOn: isoDate(5), ...body });
        expect(res.status, field).toBe(422);
        expect(res.body.errors.map((e: Body) => e.field), field).toContain(field);
      }
    });

    it('lists by next due date within the office, hides inactive ones, and is managed only by those who assign', async () => {
      const tag = `Lift ${randomUUID().slice(0, 6)}`;
      const soon = await schedule({ title: `${tag} soon`, startsOn: isoDate(20) });
      const later = await schedule({ title: `${tag} later`, startsOn: isoDate(60) });
      const page = (await as('pm').get(`/api/v1/planned-maintenance?q=${encodeURIComponent(tag)}`).expect(200)).body;
      expect(page.data.map((row: Body) => row.id)).toEqual([soon.id, later.id]);
      // Another office's property manager neither sees nor changes it; theirs they plan.
      expect((await as('pmB').get(`/api/v1/planned-maintenance/${soon.id}`)).status).toBe(404);
      expect((await as('pmB').get(`/api/v1/planned-maintenance?q=${encodeURIComponent(tag)}`).expect(200)).body.data).toEqual([]);
      expect((await as('pmB').post('/api/v1/planned-maintenance', { propertyId: b.propertyId, title: 'Pump', categoryCode: 'plumbing', frequency: 'monthly', interval: 3, startsOn: isoDate(10) })).status).toBe(201);
      // Technicians and agents do not see schedules; the accountant reads but does not plan.
      for (const who of ['tech', 'agent']) expect((await as(who).get('/api/v1/planned-maintenance')).status, who).toBe(403);
      const read = (await as('accountant').get(`/api/v1/planned-maintenance/${soon.id}`).expect(200)).body;
      expect(read.canManage).toBe(false);
      expect((await as('accountant').post('/api/v1/planned-maintenance', { propertyId: a.propertyId, title: 'x', categoryCode: 'electrical', frequency: 'monthly', interval: 1, startsOn: isoDate(5) })).status).toBe(403);
      expect((await as('otherOwner').get(`/api/v1/planned-maintenance/${soon.id}`)).status).toBe(404);
      // Deactivated: hidden by default, listed when asked.
      await as('pm').action(`/api/v1/planned-maintenance/${later.id}/deactivate`, later.version).expect(200);
      expect((await as('pm').get(`/api/v1/planned-maintenance?q=${encodeURIComponent(tag)}`).expect(200)).body.data.map((row: Body) => row.id)).toEqual([soon.id]);
      expect((await as('pm').get(`/api/v1/planned-maintenance?q=${encodeURIComponent(tag)}&filter[active]=false`).expect(200)).body.data.map((row: Body) => row.id)).toEqual([later.id]);
    });

    it('changes a schedule (a new recurrence counts the next due date again), with If-Match, and keeps its place', async () => {
      const created = await schedule({ startsOn: isoDate(10) });
      expect((await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, created.version - 1, { title: 'x' })).status).toBe(412);
      const changed = await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, created.version, { frequency: 'weekly', interval: 2, startsOn: isoDate(3), leadTimeDays: 2, title: 'Generator check' });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body).toMatchObject({ frequency: 'weekly', interval: 2, startsOn: isoDate(3), nextDueOn: isoDate(3), leadTimeDays: 2, title: 'Generator check' });
      expect((await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, changed.body.version, { propertyId: b.propertyId })).status).toBe(422);
      const audit = await fx.db.selectFrom('auditLogs').select('changes').where('entityId', '=', created.id).where('action', '=', 'planned_maintenance.updated').executeTakeFirstOrThrow();
      expect(audit.changes).toMatchObject({ recurrenceRule: { old: 'FREQ=MONTHLY;INTERVAL=6', new: 'FREQ=WEEKLY;INTERVAL=2' } });
    });
  });

  describe('schedule details', () => {
    it('sorts, filters and pages the list; "all" shows inactive ones too', async () => {
      const tag = `Pages ${randomUUID().slice(0, 6)}`;
      const made: Body[] = [];
      for (const [title, days, unitId, category] of [['C', 30, a.flat1, 'plumbing'], ['A', 50, null, 'electrical'], ['B', 40, a.flat2, 'electrical']] as const) {
        made.push(await schedule({ title: `${tag} ${title}`, startsOn: isoDate(days), categoryCode: category, ...(unitId ? { unitId } : {}) }));
      }
      const q = `q=${encodeURIComponent(tag)}`;
      const byTitle = (await as('pm').get(`/api/v1/planned-maintenance?${q}&sort=title`).expect(200)).body.data.map((row: Body) => row.title.slice(-1));
      expect(byTitle).toEqual(['A', 'B', 'C']);
      const latestFirst = (await as('pm').get(`/api/v1/planned-maintenance?${q}&sort=-nextDueOn`).expect(200)).body.data.map((row: Body) => row.title.slice(-1));
      expect(latestFirst).toEqual(['A', 'B', 'C']);
      const first = (await as('pm').get(`/api/v1/planned-maintenance?${q}&limit=2`).expect(200)).body;
      const second = (await as('pm').get(`/api/v1/planned-maintenance?${q}&limit=2&cursor=${first.page.nextCursor}`).expect(200)).body;
      expect([...first.data, ...second.data].map((row: Body) => row.title.slice(-1))).toEqual(['C', 'B', 'A']);
      expect((await as('pm').get(`/api/v1/planned-maintenance?${q}&filter[unitId]=${a.flat1}`).expect(200)).body.data).toHaveLength(1);
      expect((await as('pm').get(`/api/v1/planned-maintenance?${q}&filter[categoryCode]=electrical`).expect(200)).body.data).toHaveLength(2);
      expect((await as('pm').get(`/api/v1/planned-maintenance?${q}&filter[propertyId]=${b.propertyId}`).expect(200)).body.data).toHaveLength(0);
      await as('pm').action(`/api/v1/planned-maintenance/${made[0]!.id}/deactivate`, made[0]!.version).expect(200);
      expect((await as('pm').get(`/api/v1/planned-maintenance?${q}&filter[active]=all`).expect(200)).body.data).toHaveLength(3);
      expect((await as('pm').get(`/api/v1/planned-maintenance?${q}&filter[active]=maybe`)).status).toBe(422);
    });

    it('changes the description, supplier and priority; an unchanged change, or the same state twice, is refused or idle', async () => {
      const supplierId = await supplier(isoDate(365));
      const created = await schedule({ description: 'Check the oil', supplierContactId: supplierId });
      expect(created.supplier).toMatchObject({ id: supplierId });
      const same = await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, created.version, { title: created.title });
      expect(same.status).toBe(200);
      expect(same.body.version).toBe(created.version);
      const changed = await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, created.version, { description: null, supplierContactId: null, priorityCode: 'routine', categoryCode: 'plumbing', leadTimeDays: 0 });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body).toMatchObject({ description: null, supplier: null, priorityCode: 'routine', categoryCode: 'plumbing', leadTimeDays: 0, nextDueOn: created.nextDueOn });
      const audit = await fx.db.selectFrom('auditLogs').select('changes').where('entityId', '=', created.id).where('action', '=', 'planned_maintenance.updated').executeTakeFirstOrThrow();
      expect(audit.changes).toMatchObject({ description: { old: '[text]', new: '[text]' } });
      for (const [body, field] of [[{ startsOn: isoDate(-3) }, 'startsOn'], [{ supplierContactId: await contact('Plain') }, 'supplierContactId'], [{ priorityCode: 'never' }, 'priorityCode'], [{ frequency: 'yearly', interval: 20 }, 'interval']] as const) {
        const res = await as('pm').patch(`/api/v1/planned-maintenance/${created.id}`, changed.body.version, body);
        expect(res.status, field).toBe(422);
        expect(res.body.errors[0].field, field).toBe(field);
      }
      expect((await as('pm').action(`/api/v1/planned-maintenance/${created.id}/activate`, changed.body.version)).status).toBe(422);
      expect((await as('pmB').patch(`/api/v1/planned-maintenance/${created.id}`, changed.body.version, { title: 'x' })).status).toBe(404);
      expect((await as('accountant').patch(`/api/v1/planned-maintenance/${created.id}`, changed.body.version, { title: 'x' })).status).toBe(403);
    });

    it('refuses plans for unknown, other-office or archived properties and validates the preview', async () => {
      const base = { title: 'x', categoryCode: 'electrical', frequency: 'monthly', interval: 1, startsOn: isoDate(5) };
      expect((await as('pm').post('/api/v1/planned-maintenance', { ...base, propertyId: randomUUID() })).status).toBe(404);
      expect((await as('pm').post('/api/v1/planned-maintenance', { ...base, propertyId: b.propertyId })).status).toBe(404);
      const gone = await block(company.officeId);
      await fx.db.updateTable('properties').set({ archivedAt: new Date() }).where('id', '=', gone.propertyId).execute();
      expect((await as('pm').post('/api/v1/planned-maintenance', { ...base, propertyId: gone.propertyId })).status).toBe(422);
      for (const query of ['frequency=monthly&interval=0&startsOn=2027-01-31', 'frequency=monthly&interval=1&startsOn=2027-02-30', 'frequency=monthly&interval=1&startsOn=2027-01-31&propertyId=nope']) {
        expect((await as('pm').get(`/api/v1/planned-maintenance/preview?${query}`)).status, query).toBe(422);
      }
      expect((await as('pm').get(`/api/v1/planned-maintenance/preview?frequency=weekly&interval=2&startsOn=2027-01-04&propertyId=${randomUUID()}`)).status).toBe(404);
      expect((await as('pm').get('/api/v1/planned-maintenance/preview?frequency=weekly&interval=2&startsOn=2027-01-04').expect(200)).body.dates).toHaveLength(3);
      expect((await as('tech').get('/api/v1/planned-maintenance/preview?frequency=weekly&interval=2&startsOn=2027-01-04')).status).toBe(403);
    });
  });

  describe('the daily job (W8-S5)', () => {
    it('raises the work order lead-time days before, once, with the schedule\'s priority, and moves on', async () => {
      const due = isoDate(10);
      const created = await schedule({ unitId: a.flat1, title: 'Boiler service', categoryCode: 'plumbing', frequency: 'monthly', interval: 1, startsOn: due, leadTimeDays: 14 });
      const first = await worker.runPlannedMaintenance(company.companyId);
      expect(first.raised).toBeGreaterThanOrEqual(1);
      const raised = await raisedFor(created.id);
      expect(raised).toHaveLength(1);
      expect(raised[0]).toMatchObject({ status: 'reported', source: 'planned', priorityCode: 'planned', unitId: a.flat1, leaseId: a.leaseId, plannedDueOn: due });
      expect(raised[0]!.triagedAt).not.toBeNull();
      const record = (await as('pm').get(`/api/v1/work-orders/${raised[0]!.id}`).expect(200)).body;
      expect(record).toMatchObject({ source: 'planned', reportedBy: null, planned: { schedule: { id: created.id }, dueOn: due }, priority: { code: 'planned' } });
      expect(record.responseDueAt).not.toBeNull();
      expect(await auditActions(raised[0]!.id)).toContain('maintenance.planned_raised');
      expect((await outbox(raised[0]!.id)).map((e) => e.eventType)).toContain('maintenance.reported');
      // Again the same day: nothing new.
      await worker.runPlannedMaintenance(company.companyId);
      expect(await raisedFor(created.id)).toHaveLength(1);
      const after = (await as('pm').get(`/api/v1/planned-maintenance/${created.id}`).expect(200)).body;
      expect(after.nextDueOn > due).toBe(true);
      expect(after.lastWorkOrder).toMatchObject({ id: raised[0]!.id });
    });

    it('assigns an insured supplier; an uninsured one is left for staff, and the audit says why', async () => {
      const insured = await supplier(isoDate(365));
      const lapsed = await supplier(isoDate(-1));
      const withInsured = await schedule({ title: 'Lift service', categoryCode: 'electrical', startsOn: isoDate(5), leadTimeDays: 7, supplierContactId: insured });
      const withLapsed = await schedule({ title: 'Pump service', categoryCode: 'plumbing', startsOn: isoDate(5), leadTimeDays: 7, supplierContactId: lapsed });
      await worker.runPlannedMaintenance(company.companyId);
      const [good] = await raisedFor(withInsured.id);
      const [bad] = await raisedFor(withLapsed.id);
      expect(good).toMatchObject({ status: 'assigned' });
      const goodRecord = (await as('pm').get(`/api/v1/work-orders/${good!.id}`).expect(200)).body;
      expect(goodRecord.activeAssignment).toMatchObject({ kind: 'supplier', assignee: { id: insured }, assignedBy: null });
      expect(goodRecord.firstRespondedAt).not.toBeNull();
      expect(bad).toMatchObject({ status: 'reported' });
      const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', bad!.id).where('action', '=', 'maintenance.planned_raised').executeTakeFirstOrThrow();
      expect(audit.metadata).toMatchObject({ supplierAssigned: false, supplierSkipped: 'insurance' });
    });

    it('catches up due dates missed, skips inactive schedules, and a reactivated one continues from today', async () => {
      // A weekly schedule whose first due date was 30 days ago (as after an outage): five due dates have come.
      const catchUp = await fx.db
        .insertInto('plannedMaintenance')
        .values({ companyId: company.companyId, propertyId: a.propertyId, title: 'Weekly fire alarm test', categoryCode: 'electrical', recurrenceRule: 'FREQ=WEEKLY;INTERVAL=1', startsOn: isoDate(-30), nextDueOn: isoDate(-30), leadTimeDays: 0 })
        .returning('id')
        .executeTakeFirstOrThrow();
      await worker.runPlannedMaintenance(company.companyId);
      expect((await raisedFor(catchUp.id)).map((row) => row.plannedDueOn)).toEqual([-30, -23, -16, -9, -2].map(isoDate));
      expect((await as('pm').get(`/api/v1/planned-maintenance/${catchUp.id}`).expect(200)).body.nextDueOn).toBe(isoDate(5));
      // Inactive: nothing raised; reactivated after its due dates passed: next from today.
      const paused = await schedule({ title: 'Roof check', startsOn: isoDate(3), frequency: 'weekly', interval: 1, leadTimeDays: 0 });
      await as('pm').action(`/api/v1/planned-maintenance/${paused.id}/deactivate`, paused.version).expect(200);
      await fx.db.updateTable('plannedMaintenance').set({ startsOn: isoDate(-20), nextDueOn: isoDate(-20) }).where('id', '=', paused.id).execute();
      await worker.runPlannedMaintenance(company.companyId);
      expect(await raisedFor(paused.id)).toHaveLength(0);
      const version = (await as('pm').get(`/api/v1/planned-maintenance/${paused.id}`).expect(200)).body.version;
      const resumed = await as('pm').action(`/api/v1/planned-maintenance/${paused.id}/activate`, version).expect(200);
      expect(resumed.body.nextDueOn).toBe(isoDate(1));
      expect(await auditActions(paused.id)).toEqual(expect.arrayContaining(['planned_maintenance.deactivated', 'planned_maintenance.activated']));
    });

    it('falls back to "planned" for a priority the company no longer has, and skips a supplier who is no longer one', async () => {
      const exSupplier = await supplier(isoDate(365));
      const created = await schedule({ title: 'Tank clean', startsOn: isoDate(3), leadTimeDays: 7, supplierContactId: exSupplier });
      await fx.db.updateTable('plannedMaintenance').set({ priorityCode: 'retired_priority' }).where('id', '=', created.id).execute();
      await fx.db.updateTable('contactRelationships').set({ status: 'inactive' }).where('contactId', '=', exSupplier).execute();
      await worker.runPlannedMaintenance(company.companyId);
      const [raised] = await raisedFor(created.id);
      expect(raised).toMatchObject({ priorityCode: 'planned', status: 'reported' });
      const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', raised!.id).where('action', '=', 'maintenance.planned_raised').executeTakeFirstOrThrow();
      expect(audit.metadata).toMatchObject({ supplierSkipped: 'not-supplier' });
    });

    it('the scheduler enqueues the job for the company, and another company\'s schedules are its own', async () => {
      const created = await schedule({ title: 'Scheduled by the worker', startsOn: isoDate(2), leadTimeDays: 5 });
      const tick = await worker.runOnce();
      expect(tick.processed).toBeGreaterThanOrEqual(1);
      expect(await raisedFor(created.id)).toHaveLength(1);
      const theirs = await fx.db.selectFrom('maintenanceRequests').select('id').where('companyId', '=', other.companyId).where('source', '=', 'planned').execute();
      expect(theirs).toEqual([]);
    });
  });

  describe('SLA breaches (P8-D5)', () => {
    async function overdue() {
      const reported = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, unitId: a.flat2, categoryCode: 'plumbing', title: 'Leak', description: 'Leak', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      await as('owner').action(`/api/v1/work-orders/${reported.body.id}/triage`, reported.body.version, { priorityCode: 'urgent' }).expect(200);
      // The clock ran out an hour ago.
      await fx.db.updateTable('maintenanceRequests').set({ responseDueAt: new Date(Date.now() - 3_600_000), resolutionDueAt: new Date(Date.now() + 86_400_000) }).where('id', '=', reported.body.id).execute();
      return reported.body.id as string;
    }

    it('records a passed response due time once, audited and announced, and the list can show only breached work', async () => {
      const id = await overdue();
      const first = await worker.runSlaBreaches(company.companyId);
      expect(first.flagged).toBeGreaterThanOrEqual(1);
      const record = (await as('pm').get(`/api/v1/work-orders/${id}`).expect(200)).body;
      expect(record.responseBreachedAt).toBe(record.responseDueAt);
      expect(record.resolutionBreachedAt).toBeNull();
      await worker.runSlaBreaches(company.companyId);
      expect((await auditActions(id)).filter((action) => action === 'maintenance.sla_breached')).toHaveLength(1);
      expect((await outbox(id)).filter((e) => e.eventType === 'maintenance.sla_breached')[0]!.payload).toMatchObject({ kind: 'response' });
      const breached = (await as('pm').get('/api/v1/work-orders?limit=100&filter[breached]=true').expect(200)).body.data as Body[];
      expect(breached.find((row) => row.id === id)?.slaBreached).toEqual({ response: true, resolution: false });
      // A new priority keeps the recorded breach.
      await as('owner').action(`/api/v1/work-orders/${id}/triage`, record.version, { priorityCode: 'routine' }).expect(200);
      expect((await as('pm').get(`/api/v1/work-orders/${id}`).expect(200)).body.responseBreachedAt).toBe(record.responseBreachedAt);
    });

    it('records a passed resolution due time on responded work', async () => {
      const id = await overdue();
      await as('owner').post(`/api/v1/work-orders/${id}/updates`, { body: 'Looking into it', visibility: 'tenant' }).expect(201);
      await fx.db.updateTable('maintenanceRequests').set({ resolutionDueAt: new Date(Date.now() - 60_000) }).where('id', '=', id).execute();
      await worker.runSlaBreaches(company.companyId);
      const record = (await as('pm').get(`/api/v1/work-orders/${id}`).expect(200)).body;
      expect(record.resolutionBreachedAt).toBe(record.resolutionDueAt);
      expect((await outbox(id)).filter((e) => e.eventType === 'maintenance.sla_breached').map((e) => (e.payload as Body)['kind'])).toEqual(['resolution']);
    });

    it('a late first response records its breach as it happens; an on-time one does not', async () => {
      const id = await overdue();
      await as('owner').post(`/api/v1/work-orders/${id}/updates`, { body: 'Plumber booked for tomorrow', visibility: 'tenant' }).expect(201);
      const record = (await as('pm').get(`/api/v1/work-orders/${id}`).expect(200)).body;
      expect(record.responseBreachedAt).toBe(record.responseDueAt);
      const onTime = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, categoryCode: 'plumbing', title: 'Drip', description: 'Drip', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      await as('owner').action(`/api/v1/work-orders/${onTime.body.id}/triage`, onTime.body.version, { priorityCode: 'urgent' }).expect(200);
      await as('owner').post(`/api/v1/work-orders/${onTime.body.id}/updates`, { body: 'On our way', visibility: 'tenant' }).expect(201);
      expect((await as('pm').get(`/api/v1/work-orders/${onTime.body.id}`).expect(200)).body.responseBreachedAt).toBeNull();
      const notBreached = (await as('pm').get('/api/v1/work-orders?limit=100&filter[breached]=false').expect(200)).body.data as Body[];
      expect(notBreached.some((row) => row.id === onTime.body.id)).toBe(true);
      expect(notBreached.some((row) => row.id === id)).toBe(false);
    });
  });
});

