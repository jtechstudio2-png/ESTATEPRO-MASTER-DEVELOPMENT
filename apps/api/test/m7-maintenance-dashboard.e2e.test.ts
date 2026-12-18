import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createKysely } from '../src/database/database.module.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;

/**
 * Phase 8 milestone M7: the maintenance dashboard (MD-1; Phase 3 06 §7). Every
 * figure is the work-order list's own count with the same filters; SLA
 * performance covers work closed in the last 90 days, from the stored due,
 * first-response and completion times. Two offices, a property manager of
 * one, an agent, a technician and another company.
 */
describe('M7: maintenance dashboard', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  let officeB = '';
  const tokens: Record<string, string> = {};
  const members: Record<string, string> = {};
  const places: Record<'a' | 'b', { propertyId: string; unitId: string }> = { a: { propertyId: '', unitId: '' }, b: { propertyId: '', unitId: '' } };

  const as = (who: string) => {
    const companyId = who === 'otherOwner' ? other.companyId : company.companyId;
    const auth = <T extends { auth: (token: string, options: { type: 'bearer' }) => T; set: (name: string, value: string) => T }>(req: T) =>
      req.auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyId);
    return {
      get: (path: string) => auth(t.http.get(path)),
      post: (path: string, body: object = {}) => auth(t.http.post(path)).send(body),
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  /** Changes stored times or states the API never writes directly (triggers off, as the performance seeds). */
  async function admin(statement: (db: ReturnType<typeof createKysely>) => Promise<unknown>) {
    const db = createKysely(inject('databaseUrls').admin, 1, 'estatepro-m7-admin');
    try {
      await db.transaction().execute(async (tx) => {
        await sql`set local session_replication_role = replica`.execute(tx);
        await statement(tx);
      });
    } finally {
      await db.destroy();
    }
  }

  async function step(id: string, action: string, body: Body = {}) {
    const current = (await as('owner').get(`/api/v1/work-orders/${id}`).expect(200)).body as Body;
    const res = await as('owner').action(`/api/v1/work-orders/${id}/${action}`, current.version, body);
    expect(res.status, `${action}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body as Body;
  }

  async function report(place: 'a' | 'b', title: string): Promise<string> {
    const res = await as('owner').post('/api/v1/work-orders', { ...places[place], reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'plumbing', title: `${title} ${counter++}`, description: title });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  async function workOrder(place: 'a' | 'b', state: 'untriaged' | 'unassigned' | 'assigned' | 'on_hold' | 'awaiting' | 'completed' | 'closed', priority = 'urgent'): Promise<string> {
    const id = await report(place, state);
    if (state === 'untriaged') return id;
    await step(id, 'triage', { priorityCode: priority });
    if (state === 'unassigned') return id;
    if (state === 'awaiting') {
      await admin((db) => sql`update maintenance_requests set status = 'awaiting_approval', approval_status = 'pending' where id = ${id}::uuid`.execute(db));
      return id;
    }
    await step(id, 'assignments', { membershipId: members['tech'] });
    if (state === 'assigned') return id;
    await as('owner').post(`/api/v1/work-orders/${id}/updates`, { body: 'On our way', visibility: 'tenant' }).expect(201);
    await step(id, 'start');
    if (state === 'on_hold') {
      await step(id, 'hold', { reason: 'Parts' });
      return id;
    }
    await step(id, 'complete', { note: 'Done' });
    if (state === 'completed') return id;
    await step(id, 'close', { actualCost: { amount: '0', currency: 'GHS' }, costResponsibility: 'none' });
    return id;
  }

  const dashboard = async (who: string, query = '') => {
    const res = await as(who).get(`/api/v1/dashboards/maintenance${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Body;
  };
  const listed = async (who: string, query: string) => (await as(who).get(`/api/v1/work-orders?limit=100&${query}`).expect(200)).body.data as Body[];

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = (await fx.office(company.companyId, `M7B${counter++}`)).id;
    const now = Math.floor(Date.now() / 1000);
    const people = {
      pm: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] }),
      agent: await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] }),
      tech: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId, officeB] }),
      accountant: await fx.member(company.companyId, { roleKey: 'accountant', officeIds: [company.officeId] }),
    };
    for (const [name, member] of Object.entries(people)) members[name] = member.membershipId;
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ...Object.entries(people).map(([name, member]) => [name, member.userId, company.companyId] as const),
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m7-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m7-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    for (const [key, officeId] of [['a', company.officeId], ['b', officeB]] as const) {
      const property = await as('owner')
        .post('/api/v1/properties', { name: `Dashboard Court ${key}`, propertyTypeId: typeId, officeId, address: { countryCode: 'GH', addressLine1: `${counter++} Dash Road`, locality: 'Accra', adminArea1: 'Greater Accra' } })
        .expect(201);
      places[key].propertyId = property.body.id;
      places[key].unitId = (await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: 'Flat 1', unitTypeId: flatType }).expect(201)).body.id;
    }
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  it('is for staff who see maintenance in an office or the company', async () => {
    await dashboard('owner');
    await dashboard('pm');
    await dashboard('accountant');
    expect((await as('agent').get('/api/v1/dashboards/maintenance')).status).toBe(403);
    expect((await as('tech').get('/api/v1/dashboards/maintenance')).status).toBe(403);
    const codes = (res: { body: Body }) => (res.body.errors ?? []).map((e: Body) => `${e.field}:${e.code}`);
    expect(codes(await as('pm').get(`/api/v1/dashboards/maintenance?officeId=${officeB}`))).toEqual(['officeId:out-of-scope']);
    expect(codes(await as('owner').get('/api/v1/dashboards/maintenance?officeId=nope'))).toEqual(['officeId:invalid']);
    expect(codes(await as('owner').get('/api/v1/dashboards/maintenance?priority=Not-A-Code'))).toEqual(['priority:invalid']);
    expect(codes(await as('owner').get('/api/v1/dashboards/maintenance?days=7'))).toEqual(['days:unknown-parameter']);
  });

  it('counts every queue exactly as the list it opens, in scope and with the office and priority filters', async () => {
    const created = {
      untriaged: await workOrder('a', 'untriaged'),
      unassigned: await workOrder('a', 'unassigned'),
      routineUnassigned: await workOrder('a', 'unassigned', 'routine'),
      assigned: await workOrder('a', 'assigned', 'routine'),
      onHold: await workOrder('a', 'on_hold'),
      awaiting: await workOrder('a', 'awaiting'),
      completed: await workOrder('a', 'completed'),
      elsewhere: await workOrder('b', 'unassigned'),
      elsewhereDone: await workOrder('b', 'completed'),
    };
    // A breached response and one with under a quarter of its target left are at risk; the rest are not.
    await admin((db) => sql`update maintenance_requests set response_due_at = now() - interval '1 hour' where id = ${created.unassigned}::uuid`.execute(db));
    await admin((db) => sql`update maintenance_requests set triaged_at = now() - interval '10 hours', response_due_at = now() + interval '1 hour' where id = ${created.elsewhere}::uuid`.execute(db));

    const queues = [['at_risk', 'slaRisk'], ['unassigned', 'unassigned'], ['awaiting_approval', 'awaitingApproval'], ['on_hold', 'onHold'], ['to_close', 'toClose']] as const;
    for (const [who, query, listQuery] of [
      ['owner', '', ''],
      ['owner', `?officeId=${officeB}`, `filter[officeId]=${officeB}&`],
      ['owner', '?priority=urgent', 'filter[priority]=urgent&'],
      ['pm', '', ''],
      ['accountant', `?officeId=${company.officeId}&priority=routine`, `filter[officeId]=${company.officeId}&filter[priority]=routine&`],
    ] as const) {
      const body = await dashboard(who, query);
      for (const [queue, key] of queues) {
        const rows = await listed(who, `${listQuery}filter[queue]=${queue}`);
        const figure = key === 'slaRisk' ? body.slaRisk.count : body.queues[key];
        expect(figure, `${who} ${query} ${queue}`).toBe(rows.length);
      }
    }
    const all = await dashboard('owner');
    expect(all.slaRisk.rows.map((row: Body) => row.id)).toEqual([created.unassigned, created.elsewhere]);
    expect(all.slaRisk.rows[0]).toMatchObject({ due: { kind: 'response', breached: true }, timezone: 'Africa/Accra' });
    // Unassigned is open work with nobody on it, untriaged reports included (Phase 3 06 §7).
    expect(all.queues).toMatchObject({ unassigned: 4, awaitingApproval: 1, onHold: 1, toClose: 2 });
    // The property manager of office A sees office A only.
    const pm = await dashboard('pm');
    expect(pm.slaRisk.rows.map((row: Body) => row.id)).toEqual([created.unassigned]);
    expect(pm.queues).toMatchObject({ unassigned: 3, toClose: 1 });
    // Another company sees none of it.
    const elsewhere = await dashboard('otherOwner');
    expect(elsewhere.slaRisk.count).toBe(0);
    expect(elsewhere.queues).toEqual({ unassigned: 0, awaitingApproval: 0, onHold: 0, toClose: 0 });
    expect(elsewhere.performance.rows).toEqual([]);
  });

  it('measures SLA performance of the last 90 days per priority from stored times', async () => {
    const met = await workOrder('a', 'closed');
    const missed = await workOrder('a', 'closed');
    const old = await workOrder('a', 'closed');
    const routine = await workOrder('b', 'closed', 'routine');
    await workOrder('a', 'untriaged').then((id) => step(id, 'cancel', { reason: 'Duplicate' }));
    await admin(async (db) => {
      // Met: responded and completed well before their due times; 120 minutes from triage to completion.
      await sql`update maintenance_requests set triaged_at = now() - interval '3 hours', first_responded_at = now() - interval '170 minutes', completed_at = now() - interval '1 hour',
                      response_due_at = now() + interval '1 day', resolution_due_at = now() + interval '2 days' where id = ${met}::uuid`.execute(db);
      // Missed both: the first response and the completion came after their due times; 240 minutes to completion.
      await sql`update maintenance_requests set triaged_at = now() - interval '5 hours', first_responded_at = now() - interval '3 hours', completed_at = now() - interval '1 hour',
                      response_due_at = now() - interval '4 hours', resolution_due_at = now() - interval '2 hours' where id = ${missed}::uuid`.execute(db);
      // Closed 100 days ago: outside the window.
      await sql`update maintenance_requests set closed_at = now() - interval '100 days' where id = ${old}::uuid`.execute(db);
    });
    const perf = (await dashboard('owner')).performance;
    expect(perf.days).toBe(90);
    expect(perf.publicHolidaysApplied).toBe(false);
    const urgent = perf.rows.find((row: Body) => row.priority.code === 'urgent');
    expect(urgent).toMatchObject({ jobs: 2, responseMet: 1, responseMeasured: 2, resolutionMet: 1, resolutionMeasured: 2, medianResolutionMinutes: 180 });
    expect(perf.rows.find((row: Body) => row.priority.code === 'routine')).toMatchObject({ jobs: 1 });
    // Priorities in rank order; the office and priority filters apply; the office-A manager does not see office B's job.
    expect(perf.rows.map((row: Body) => row.priority.code)).toEqual(['urgent', 'routine']);
    expect((await dashboard('owner', '?priority=routine')).performance.rows.map((row: Body) => row.priority.code)).toEqual(['routine']);
    expect((await dashboard('pm')).performance.rows.map((row: Body) => row.priority.code)).toEqual(['urgent']);
    expect(routine).toBeTruthy();
  });

  it('opens the list with the at-risk queue', async () => {
    const res = await as('owner').get('/api/v1/work-orders?filter[queue]=at_risk&sort=due');
    expect(res.status).toBe(200);
    for (const row of res.body.data as Body[]) expect(['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold']).toContain(row.status);
  });
});
