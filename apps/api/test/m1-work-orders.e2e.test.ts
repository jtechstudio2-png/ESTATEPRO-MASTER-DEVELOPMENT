import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8300000 + counter++).padStart(7, '0')}`;
const minutes = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000);

/**
 * Phase 8 milestone M1: work orders reported by staff, triage and the SLA
 * clock (P8-D5, P8-D6), cancelling, updates and the first response, settings
 * and SLA policies, scopes (office, own, assigned with two technicians, other
 * companies), queues, and the unit "Under maintenance" for its work order
 * (W8-S4, P8-D14).
 */
describe('M1: work orders, triage and SLA', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  let officeB: string;
  const tokens: Record<string, string> = {};
  const members: Record<string, string> = {};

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

  async function contact(name = `Person ${randomUUID().slice(0, 6)}`) {
    const res = await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  /** A block with two flats in an office; flat 1 let to a tenant. */
  async function block(officeId: string) {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Work Order Court ${counter}`, propertyTypeId: typeId, officeId,
        address: { countryCode: 'GH', addressLine1: `${counter++} Repair Road`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const units: string[] = [];
    for (const label of ['Flat 1', 'Flat 2']) {
      const unit = await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: label, unitTypeId: flatType });
      expect(unit.status, JSON.stringify(unit.body)).toBe(201);
      units.push(unit.body.id);
    }
    const tenant = await contact(`Tenant ${randomUUID().slice(0, 6)}`);
    const lease = await fx.db
      .insertInto('leases')
      .values({ companyId: company.companyId, reference: `LSE-M1-${fx.uniqueSuffix()}`, unitId: units[0]!, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2026-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.insertInto('leaseParties').values({ companyId: company.companyId, leaseId: lease.id, contactId: tenant.id, partyRole: 'tenant', isPrimary: true }).execute();
    return { propertyId: property.body.id as string, flat1: units[0]!, flat2: units[1]!, leaseId: lease.id, tenantId: tenant.id };
  }

  async function report(who: string, body: Body) {
    const res = await as(who).post('/api/v1/work-orders', body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Body;
  }
  const record = async (id: string, who = 'owner') => (await as(who).get(`/api/v1/work-orders/${id}`).expect(200)).body as Body;

  let a: Awaited<ReturnType<typeof block>>;
  let b: Awaited<ReturnType<typeof block>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = (await fx.office(company.companyId, `M1B${counter++}`)).id;
    const now = Math.floor(Date.now() / 1000);
    const people = {
      pm: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] }),
      admin: await fx.member(company.companyId, { roleKey: 'office_admin', officeIds: [company.officeId] }),
      agent: await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] }),
      accountant: await fx.member(company.companyId, { roleKey: 'accountant' }),
      tech1: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
      tech2: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
    };
    for (const [name, member] of Object.entries(people)) members[name] = member.membershipId;
    members['owner'] = company.ownerMembershipId;
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ...Object.entries(people).map(([name, member]) => [name, member.userId, company.companyId] as const),
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m1-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m1-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    a = await block(company.officeId);
    b = await block(officeB);
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  describe('reporting (MR-2)', () => {
    it('records a problem as Reported, without a priority, on the live lease, for its tenant, with history, audit and an outbox event', async () => {
      const wo = await report('owner', {
        propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'tenant' }, source: 'phone', categoryCode: 'plumbing',
        title: 'Kitchen tap leaking', description: 'Drips all night', accessInstructions: 'Key with the caretaker', tenantAvailability: 'Mornings', permissionToEnter: true,
      });
      expect(wo).toMatchObject({
        status: 'reported', priority: null, due: null, triagedAt: null, categoryCode: 'plumbing', source: 'phone',
        unit: { id: a.flat1, name: 'Flat 1' }, lease: { id: a.leaseId }, reportedBy: { kind: 'contact', id: a.tenantId },
        accessInstructions: 'Key with the caretaker', permissionToEnter: true, emergencyCategory: false, canTriage: true, canCancel: true, canUpdate: true,
      });
      expect(wo.reference).toMatch(/^WO-/);
      const history = (await as('owner').get(`/api/v1/work-orders/${wo.id}/history`).expect(200)).body as Body[];
      expect(history).toEqual([expect.objectContaining({ fromStatus: null, toStatus: 'reported', changedBy: expect.objectContaining({ id: members['owner'] }) })]);
      const audit = await fx.db.selectFrom('auditLogs').select(['action', 'metadata']).where('entityId', '=', wo.id).execute();
      expect(audit).toEqual([expect.objectContaining({ action: 'maintenance.reported' })]);
      expect(JSON.stringify(audit)).not.toMatch(/Drips|caretaker/);
      const outbox = await fx.db.selectFrom('outboxEvents').select('eventType').where('aggregateId', '=', wo.id).execute();
      expect(outbox.map((e) => e.eventType)).toEqual(['maintenance.reported']);

      // A second report on the same flat and category lists the first as a possible duplicate.
      const again = await report('owner', { propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'Tap', description: 'Tap again' });
      expect(again.possibleDuplicates).toEqual([{ id: wo.id, name: wo.reference }]);
      expect(again.reportedBy).toMatchObject({ kind: 'member', id: members['owner'] });
    });

    it('reports on common areas and for any contact; refuses what does not fit', async () => {
      const caller = await contact('Neighbour');
      const common = await report('owner', { propertyId: a.propertyId, reportedBy: { kind: 'contact', contactId: caller.id }, source: 'email', categoryCode: 'common_areas', title: 'Stair light', description: 'Out on floor 2' });
      expect(common).toMatchObject({ unit: null, lease: null, unitState: null, reportedBy: { kind: 'contact', id: caller.id } });

      const refusals: [Body, string, string][] = [
        [{ propertyId: a.propertyId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'not_a_category', title: 'x', description: 'x' }, 'categoryCode', 'unknown-code'],
        [{ propertyId: a.propertyId, unitId: b.flat1, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' }, 'unitId', 'not-found'],
        [{ propertyId: a.propertyId, unitId: a.flat2, leaseId: a.leaseId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' }, 'leaseId', 'other-unit'],
        [{ propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'tenant' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' }, 'reportedBy.kind', 'no-lease'],
        [{ propertyId: a.propertyId, reportedBy: { kind: 'contact', contactId: randomUUID() }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' }, 'reportedBy.contactId', 'not-found'],
      ];
      for (const [body, field, code] of refusals) {
        const res = await as('owner').post('/api/v1/work-orders', body);
        expect(res.status, JSON.stringify(res.body)).toBe(422);
        expect(res.body.errors).toContainEqual(expect.objectContaining({ field, code }));
      }
      // A property manager of office A cannot report on office B; the accountant does not report at all.
      const pmOnB = await as('pm').post('/api/v1/work-orders', { propertyId: b.propertyId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' });
      expect(pmOnB.status).toBe(422);
      expect(pmOnB.body.errors).toContainEqual(expect.objectContaining({ field: 'propertyId', code: 'not-found' }));
      await as('accountant').post('/api/v1/work-orders', { propertyId: a.propertyId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' }).expect(403);
      // Portal reports are M5: a staff report cannot claim a portal channel.
      await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, reportedBy: { kind: 'me' }, source: 'tenant_portal', categoryCode: 'plumbing', title: 'x', description: 'x' }).expect(422);
    });
  });

  describe('triage and the SLA clock (MR-4, P8-D5, P8-D6)', () => {
    it('starts the clock at triage, on the clock for an emergency; a change of priority counts from the first triage', async () => {
      const wo = await report('pm', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'electrical', title: 'Sparks', description: 'Socket sparks' });
      await as('pm').post(`/api/v1/work-orders/${wo.id}/triage`).send({ priorityCode: 'emergency' }).expect(428);
      await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, wo.version + 5, { priorityCode: 'emergency' }).expect(412);
      const unknown = await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, wo.version, { priorityCode: 'whenever' });
      expect(unknown.status).toBe(422);
      const triaged = (await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, wo.version, { priorityCode: 'emergency' }).expect(200)).body as Body;
      expect(triaged).toMatchObject({ status: 'reported', priority: { code: 'emergency', rank: 1 }, businessHoursOnly: false, triagedBy: { id: members['pm'] }, due: { kind: 'response', breached: false } });
      expect(minutes(triaged.triagedAt, triaged.responseDueAt)).toBe(120);
      expect(minutes(triaged.triagedAt, triaged.resolutionDueAt)).toBe(1440);

      const urgent = (await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, triaged.version, { priorityCode: 'urgent' }).expect(200)).body as Body;
      expect(urgent.triagedAt).toBe(triaged.triagedAt);
      expect(minutes(urgent.triagedAt, urgent.responseDueAt)).toBe(1440);
      const audit = await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', wo.id).orderBy('occurredAt').execute();
      expect(audit.map((row) => row.action)).toEqual(['maintenance.reported', 'maintenance.triaged', 'maintenance.reprioritised']);
      // Agents and technicians do not triage.
      await as('agent').action(`/api/v1/work-orders/${wo.id}/triage`, urgent.version, { priorityCode: 'routine' }).expect(403);
    });

    it('counts business hours in the office\'s working hours, skipping company closures; without hours it runs on the clock', async () => {
      const wo = await report('owner', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'appliances', title: 'Oven', description: 'Oven does not heat' });
      // No working hours yet: routine (business hours) runs on the clock.
      const clock = (await as('owner').action(`/api/v1/work-orders/${wo.id}/triage`, wo.version, { priorityCode: 'routine' }).expect(200)).body as Body;
      expect(clock.businessHoursOnly).toBe(true);
      expect(minutes(clock.triagedAt, clock.responseDueAt)).toBe(4320);

      const hours = { mon: { start: '08:00', end: '17:00' }, tue: { start: '08:00', end: '17:00' }, wed: { start: '08:00', end: '17:00' }, thu: { start: '08:00', end: '17:00' }, fri: { start: '08:00', end: '17:00' } };
      await as('owner').put('/api/v1/settings/maintenance', { workingHours: [{ officeId: company.officeId, hours }] }).expect(200);
      const closure = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date(Date.now() + 2 * 86_400_000));
      await fx.db.insertInto('companyHolidays').values({ companyId: company.companyId, officeId: null, holidayDate: closure, name: 'Company day' }).execute();
      const second = await report('owner', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'appliances', title: 'Fridge', description: 'Fridge warm' });
      const working = (await as('owner').action(`/api/v1/work-orders/${second.id}/triage`, second.version, { priorityCode: 'routine' }).expect(200)).body as Body;
      const { rows } = await sql<{ response: Date; resolution: Date }>`
        select app.maintenance_due_at(${working.triagedAt}::timestamptz, 4320, true, 'Africa/Accra', ${JSON.stringify(hours)}::jsonb, array[${closure}]::date[]) as response,
               app.maintenance_due_at(${working.triagedAt}::timestamptz, 20160, true, 'Africa/Accra', ${JSON.stringify(hours)}::jsonb, array[${closure}]::date[]) as resolution`.execute(fx.db);
      expect(new Date(working.responseDueAt).toISOString()).toBe(rows[0]!.response.toISOString());
      expect(new Date(working.resolutionDueAt).toISOString()).toBe(rows[0]!.resolution.toISOString());
      expect(minutes(working.triagedAt, working.responseDueAt)).toBeGreaterThan(4320);
      // The earlier work order keeps the due times it was given (P8-D5).
      expect((await record(wo.id)).responseDueAt).toBe(clock.responseDueAt);
    });

    it('cancels a duplicate from triage, and marks the unit "Under maintenance" for its work order (P8-D14)', async () => {
      const first = await report('pm', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'doors_windows_locks', title: 'Lock', description: 'Front door lock stiff' });
      const second = await report('pm', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'doors_windows_locks', title: 'Lock again', description: 'Same lock' });
      const duplicate = (await as('pm').action(`/api/v1/work-orders/${second.id}/triage`, second.version, { duplicateOfId: first.id }).expect(200)).body as Body;
      expect(duplicate).toMatchObject({ status: 'cancelled', duplicateOf: { id: first.id, name: first.reference }, cancelledReason: `Duplicate of ${first.reference}`, due: null, canTriage: false });
      const history = (await as('pm').get(`/api/v1/work-orders/${second.id}/history`).expect(200)).body as Body[];
      expect(history.at(-1)).toMatchObject({ toStatus: 'cancelled', note: `Duplicate of ${first.reference}` });

      const marked = (await as('pm').action(`/api/v1/work-orders/${first.id}/triage`, first.version, { priorityCode: 'urgent', unitUnderMaintenance: true }).expect(200)).body as Body;
      expect(marked.unitState).toMatchObject({ availability: 'under_maintenance', forWorkOrder: { id: first.id, name: first.reference } });
      const unit = (await as('pm').get(`/api/v1/units/${a.flat2}`).expect(200)).body as Body;
      expect(unit).toMatchObject({ availability: 'under_maintenance', availabilityWorkOrderId: first.id, availabilityNote: `Work order ${first.reference}` });
      // A person makes the unit available again; the link goes with it.
      const freed = (await as('pm').action(`/api/v1/units/${a.flat2}/availability`, unit.version, { availability: 'available' }).expect(200)).body as Body;
      expect(freed).toMatchObject({ availability: 'available', availabilityWorkOrderId: null });
      // Only an open work order on that unit can be named.
      const flat1Order = await report('pm', { propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'x', description: 'x' });
      const wrongUnit = await as('pm').action(`/api/v1/units/${a.flat2}/availability`, freed.version, { availability: 'under_maintenance', workOrderId: flat1Order.id });
      expect(wrongUnit.status).toBe(422);
      expect(wrongUnit.body.errors).toContainEqual(expect.objectContaining({ field: 'workOrderId', code: 'not-found' }));
      const closed = await as('pm').action(`/api/v1/units/${a.flat2}/availability`, freed.version, { availability: 'under_maintenance', workOrderId: second.id });
      expect(closed.body.errors).toContainEqual(expect.objectContaining({ field: 'workOrderId', code: 'not-open' }));
      // Common-area work has no unit to mark; an agent cannot mark units.
      const common = await report('pm', { propertyId: a.propertyId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'common_areas', title: 'Gate', description: 'Gate stuck' });
      const noUnit = await as('pm').action(`/api/v1/work-orders/${common.id}/triage`, common.version, { priorityCode: 'routine', unitUnderMaintenance: true });
      expect(noUnit.body.errors).toContainEqual(expect.objectContaining({ field: 'unitUnderMaintenance', code: 'no-unit' }));
    });
  });

  describe('cancelling (MR-8)', () => {
    it('cancels with a reason, finally; completed work is closed instead (M3)', async () => {
      const wo = await report('pm', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'pest_control', title: 'Ants', description: 'Ants in the kitchen' });
      const short = await as('pm').action(`/api/v1/work-orders/${wo.id}/cancel`, wo.version, { reason: 'no' });
      expect(short.status).toBe(422);
      await as('agent').action(`/api/v1/work-orders/${wo.id}/cancel`, wo.version, { reason: 'Not needed' }).expect(403);
      const cancelled = (await as('pm').action(`/api/v1/work-orders/${wo.id}/cancel`, wo.version, { reason: 'Tenant sorted it out' }).expect(200)).body as Body;
      expect(cancelled).toMatchObject({ status: 'cancelled', cancelledReason: 'Tenant sorted it out', canCancel: false, canUpdate: false });
      await as('pm').action(`/api/v1/work-orders/${wo.id}/cancel`, cancelled.version, { reason: 'Again' }).expect(422);
      await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, cancelled.version, { priorityCode: 'routine' }).expect(422);
      await as('pm').post(`/api/v1/work-orders/${wo.id}/updates`, { body: 'x', visibility: 'internal' }).expect(422);
    });
  });

  describe('updates and the first response (MR-3)', () => {
    it('keeps the response clock running until the first update a tenant sees', async () => {
      const wo = await report('pm', { propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'tenant' }, source: 'phone', categoryCode: 'heating', title: 'No hot water', description: 'Since Monday' });
      const triaged = (await as('pm').action(`/api/v1/work-orders/${wo.id}/triage`, wo.version, { priorityCode: 'urgent' }).expect(200)).body as Body;
      await as('pm').post(`/api/v1/work-orders/${wo.id}/updates`, { body: 'Called the plumber', visibility: 'internal' }).expect(201);
      expect((await record(wo.id)).firstRespondedAt).toBeNull();
      const updates = (await as('pm').post(`/api/v1/work-orders/${wo.id}/updates`, { body: 'A plumber will call today', visibility: 'tenant' }).expect(201)).body as Body[];
      expect(updates.map((u) => u.visibility)).toEqual(['internal', 'tenant']);
      expect(updates[1]!.author).toMatchObject({ kind: 'member', id: members['pm'] });
      const after = await record(wo.id);
      expect(after.firstRespondedAt).not.toBeNull();
      expect(after.due).toMatchObject({ kind: 'resolution', at: triaged.resolutionDueAt });
      const outbox = await fx.db.selectFrom('outboxEvents').select(['eventType', 'payload']).where('aggregateId', '=', wo.id).where('eventType', '=', 'maintenance.update_posted').execute();
      expect(outbox).toHaveLength(1);
      await as('pm').post(`/api/v1/work-orders/${wo.id}/updates`, { body: 'x', visibility: 'everyone' }).expect(422);
      // The accountant reads, but does not post.
      await as('accountant').post(`/api/v1/work-orders/${wo.id}/updates`, { body: 'x', visibility: 'internal' }).expect(403);
    });
  });

  describe('scopes', () => {
    it('office, own and assigned scopes; technicians see only their own active work; other companies nothing', async () => {
      const onA = await report('owner', { propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'A', description: 'A' });
      const onB = await report('owner', { propertyId: b.propertyId, unitId: b.flat1, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'B', description: 'B' });
      const byAgent = await report('agent', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'Agent', description: 'Seen at a viewing' });

      const ids = async (who: string) => ((await as(who).get('/api/v1/work-orders?limit=100').expect(200)).body.data as Body[]).map((row) => row.id as string);
      const pm = await ids('pm');
      expect(pm).toContain(onA.id);
      expect(pm).not.toContain(onB.id);
      expect(await ids('agent')).toEqual([byAgent.id]);
      expect(await ids('accountant')).toEqual(expect.arrayContaining([onA.id, onB.id, byAgent.id]));
      await as('pm').get(`/api/v1/work-orders/${onB.id}`).expect(404);
      await as('agent').get(`/api/v1/work-orders/${onA.id}`).expect(404);
      // The agent adds updates to their own report only (W8-D4).
      await as('agent').post(`/api/v1/work-orders/${byAgent.id}/updates`, { body: 'Tenant mentioned it again', visibility: 'internal' }).expect(201);

      // Two technicians: only the one assigned sees the job (P8-D8).
      const triaged = (await as('owner').action(`/api/v1/work-orders/${onA.id}/triage`, onA.version, { priorityCode: 'routine' }).expect(200)).body as Body;
      await fx.db.updateTable('maintenanceRequests').set({ status: 'assigned' }).where('id', '=', onA.id).execute();
      await fx.db.insertInto('maintenanceAssignments').values({ companyId: company.companyId, requestId: onA.id, assigneeMembershipId: members['tech1']!, status: 'active' }).execute();
      expect(await ids('tech1')).toEqual([onA.id]);
      expect(await ids('tech2')).toEqual([]);
      const seen = await record(onA.id, 'tech1');
      expect(seen).toMatchObject({ assignee: expect.any(String), accessInstructions: null, canTriage: false, canCancel: false, canUpdate: true });
      await as('tech2').get(`/api/v1/work-orders/${onA.id}`).expect(404);
      await as('tech1').post(`/api/v1/work-orders/${onA.id}/updates`, { body: 'On my way', visibility: 'tenant' }).expect(201);
      await as('tech2').post(`/api/v1/work-orders/${onA.id}/updates`, { body: 'x', visibility: 'internal' }).expect(404);
      await as('tech1').action(`/api/v1/work-orders/${onA.id}/triage`, triaged.version, { priorityCode: 'urgent' }).expect(403);
      await as('tech1').get('/api/v1/settings/maintenance').expect(200);

      // Another company sees nothing of these.
      await as('otherOwner').get(`/api/v1/work-orders/${onA.id}`).expect(404);
      expect(((await as('otherOwner').get('/api/v1/work-orders').expect(200)).body.data as Body[]).length).toBe(0);
      await as('otherOwner').get(`/api/v1/work-orders/${onA.id}/history`).expect(404);
    });
  });

  describe('lists and queues (MR-1, SH-4 badges)', () => {
    it('filters by queue, status, place and text, and sorts by the running clock', async () => {
      const untriaged = await report('owner', { propertyId: b.propertyId, unitId: b.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'gas', title: 'Gas smell queue', description: 'Smell of gas' });
      const late = await report('owner', { propertyId: b.propertyId, unitId: b.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'electrical', title: 'Late queue', description: 'Breaker trips' });
      await as('owner').action(`/api/v1/work-orders/${late.id}/triage`, late.version, { priorityCode: 'emergency' }).expect(200);
      await fx.db.updateTable('maintenanceRequests').set({ responseDueAt: new Date(Date.now() - 3_600_000) }).where('id', '=', late.id).execute();

      const list = async (query: string) => ((await as('owner').get(`/api/v1/work-orders?filter[propertyId]=${b.propertyId}&${query}`).expect(200)).body.data as Body[]).map((row) => row.reference as string);
      expect(await list('filter[queue]=untriaged')).toContain(untriaged.reference);
      expect(await list('filter[queue]=untriaged')).not.toContain(late.reference);
      expect(await list('filter[queue]=breaching')).toEqual([late.reference]);
      expect(await list('filter[queue]=unassigned')).toEqual(expect.arrayContaining([untriaged.reference, late.reference]));
      expect(await list(`q=${encodeURIComponent('Gas smell')}`)).toEqual([untriaged.reference]);
      expect(await list('filter[status]=cancelled')).toEqual([]);
      const breached = ((await as('owner').get(`/api/v1/work-orders?filter[propertyId]=${b.propertyId}&filter[queue]=breaching`).expect(200)).body.data as Body[])[0]!;
      expect(breached.due).toMatchObject({ kind: 'response', breached: true });
      // Due first: the breached one comes before the untriaged (reported a moment later).
      const sorted = await list('sort=due');
      expect(sorted.indexOf(late.reference)).toBeLessThan(sorted.indexOf(untriaged.reference));
      // Pages follow one another without gaps.
      const page1 = (await as('owner').get(`/api/v1/work-orders?filter[propertyId]=${b.propertyId}&limit=1`).expect(200)).body as Body;
      const page2 = (await as('owner').get(`/api/v1/work-orders?filter[propertyId]=${b.propertyId}&limit=1&cursor=${page1.page.nextCursor}`).expect(200)).body as Body;
      expect(page2.data[0].id).not.toBe(page1.data[0].id);
      await as('owner').get('/api/v1/work-orders?filter[queue]=everything').expect(422);
    });
  });

  describe('settings and SLA policies (ST-3)', () => {
    it('reads defaults, saves company settings and targets, refuses bad input and members without settings.manage', async () => {
      const defaults = (await as('pm').get('/api/v1/settings/maintenance').expect(200)).body as Body;
      expect(defaults.priorities.map((p: Body) => p.priorityCode)).toEqual(['emergency', 'urgent', 'routine', 'planned']);
      expect(defaults).toMatchObject({ publicHolidaysApplied: false, emergencyGuidance: null });
      await as('pm').put('/api/v1/settings/maintenance', { emergencyCategories: ['gas'] }).expect(403);

      const bad = await as('owner').put('/api/v1/settings/maintenance', {
        emergencyCategories: ['gas', 'not_a_category'],
        workingHours: [{ officeId: randomUUID(), hours: null }, { officeId: officeB, hours: { mon: { start: '17:00', end: '08:00' } } }],
      });
      expect(bad.status).toBe(422);
      expect(bad.body.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ field: 'emergencyCategories.1', code: 'unknown-code' }),
        expect.objectContaining({ field: 'workingHours.0.officeId', code: 'not-found' }),
        expect.objectContaining({ field: 'workingHours.1.hours.mon', code: 'range' }),
      ]));
      const saved = (await as('owner').put('/api/v1/settings/maintenance', { emergencyCategories: ['gas', 'water_supply'], emergencyGuidance: 'Turn off the gas at the meter and call us.', photoRequiredCategories: ['plumbing'] }).expect(200)).body as Body;
      expect(saved).toMatchObject({ emergencyCategories: ['gas', 'water_supply'], emergencyGuidance: 'Turn off the gas at the meter and call us.', photoRequiredCategories: ['plumbing'] });
      const audit = await fx.db.selectFrom('auditLogs').select('changes').where('companyId', '=', company.companyId).where('action', '=', 'settings.maintenance_updated').execute();
      expect(JSON.stringify(audit)).not.toMatch(/meter/);
      const gas = await report('owner', { propertyId: a.propertyId, unitId: a.flat1, reportedBy: { kind: 'tenant' }, source: 'phone', categoryCode: 'gas', title: 'Gas', description: 'Smell of gas' });
      expect(gas.emergencyCategory).toBe(true);

      await as('pm').put('/api/v1/sla-policies/urgent', { responseMinutes: 60, resolutionMinutes: 600, businessHoursOnly: false }).expect(403);
      const range = await as('owner').put('/api/v1/sla-policies/urgent', { responseMinutes: 600, resolutionMinutes: 60, businessHoursOnly: false });
      expect(range.status).toBe(422);
      await as('owner').put('/api/v1/sla-policies/whenever', { responseMinutes: 60, resolutionMinutes: 600, businessHoursOnly: false }).expect(404);
      const policy = (await as('owner').put('/api/v1/sla-policies/urgent', { responseMinutes: 60, resolutionMinutes: 600, businessHoursOnly: false }).expect(200)).body as Body;
      expect(policy).toMatchObject({ priorityCode: 'urgent', responseMinutes: 60, companyOverride: true, rank: 2 });
      const triaged = (await as('owner').action(`/api/v1/work-orders/${gas.id}/triage`, gas.version, { priorityCode: 'urgent' }).expect(200)).body as Body;
      expect(minutes(triaged.triagedAt, triaged.responseDueAt)).toBe(60);
      // The other company still has the platform's targets.
      const otherPolicies = (await as('otherOwner').get('/api/v1/sla-policies').expect(200)).body as Body[];
      expect(otherPolicies.find((p) => p.priorityCode === 'urgent')).toMatchObject({ responseMinutes: 1440, companyOverride: false });
    });
  });
});
