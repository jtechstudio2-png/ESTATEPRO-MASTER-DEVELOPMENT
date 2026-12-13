import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createKysely, type Db } from '../src/database/database.module.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';
import { settleDatabase } from './support/settle.js';

/**
 * Work orders at scale (Phase 8 readiness §10: API p95 under 1,000 ms at
 * 100,000 work orders with 20,000 open, 300,000 status history rows and
 * 200,000 updates, with two companies of that size). Each company: 2,000
 * properties of 10 units; 100,000 work orders over two years, 20,000 of them
 * open across every open status (2,000 not yet triaged), three history rows
 * and two updates each; a technician assigned to one open job in ten.
 * Measured (M1): the work-order list as owner (all), property manager
 * (office) and technician (assigned), its queues, search, a record with its
 * updates and history, the settings, and the writes (report, triage, post an
 * update, cancel).
 */
const PROPERTIES = 2_000;
const UNITS_PER_PROPERTY = 10;
const ORDERS = 100_000;
const OPEN = 20_000;
const TARGET_P95_MS = 1_000;

async function seed(admin: Db, companyId: string, officeId: string, ownerMembership: string, techMembership: string, prefix: string): Promise<void> {
  const type = await admin.selectFrom('propertyTypes').select('id').where('code', '=', 'apartment_building').where('companyId', 'is', null).executeTakeFirstOrThrow();
  const policies = await admin.selectFrom('slaPolicies').select(['id', 'priorityCode']).where('companyId', 'is', null).execute();
  const policy = (code: string) => policies.find((p) => p.priorityCode === code)!.id;
  await admin.transaction().execute(async (tx) => {
    // Row triggers off (session_replication_role): the lifecycle and history rules are covered by SQL suites 25 and 26.
    await sql`set local session_replication_role = replica`.execute(tx);
    await sql`
      with addr as (
        insert into addresses (company_id, country_code, address_line_1, locality, admin_area_1, formatted)
        select ${companyId}::uuid, 'GH', n || ' Repair Road', 'Accra', 'Greater Accra', n || ' Repair Road, Accra' from generate_series(1, ${PROPERTIES}) n
        returning id),
      numbered as (select id, row_number() over () as n from addr)
      insert into properties (company_id, reference, property_type_id, office_id, address_id, jurisdiction_code, timezone, name, created_by)
      select ${companyId}::uuid, ${prefix} || 'P-' || n, ${type.id}::uuid, ${officeId}::uuid, id, 'GH', 'Africa/Accra', 'Repair court ' || n, ${ownerMembership}::uuid
        from numbered`.execute(tx);
    await sql`
      insert into units (company_id, property_id, reference, unit_label)
      select p.company_id, p.id, p.reference || '-U' || u, 'Flat ' || u
        from properties p cross join generate_series(1, ${UNITS_PER_PROPERTY}) u where p.company_id = ${companyId}::uuid and p.reference like ${prefix + 'P-%'}`.execute(tx);
    // Work order n: unit n % 20,000; reported n minutes apart over two years. The last 20,000 are open.
    await sql`
      with u as (select id, property_id, row_number() over (order by reference) - 1 as k from units where company_id = ${companyId}::uuid and reference like ${prefix + 'P-%'}),
      n as (select g as n, case when g > ${ORDERS - OPEN} then
                    (array['reported','reported','assigned','assigned','assigned','in_progress','in_progress','on_hold','awaiting_approval','completed'])[1 + (g % 10)]
                  else (case when g % 20 = 0 then 'cancelled' else 'closed' end) end as status
              from generate_series(1, ${ORDERS}) g)
      insert into maintenance_requests (company_id, reference, property_id, unit_id, source, reported_by_membership_id, category_code, title, description,
                                        sla_policy_id, priority_code, status, reported_at, triaged_at, response_due_at, resolution_due_at, first_responded_at,
                                        completed_at, closed_at, cost_responsibility, currency_code, actual_cost, cancelled_reason,
                                        approval_status, approved_at, approved_by_membership_id, on_hold_reason)
      select ${companyId}::uuid, ${prefix} || 'WO-' || n.n, u.property_id, u.id, 'staff', ${ownerMembership}::uuid,
             (array['plumbing','electrical','air_conditioning','appliances','doors_windows_locks'])[1 + (n.n % 5)],
             'Job ' || n.n, 'Work order ' || n.n,
             t.policy, t.priority, n.status, r.at, case when t.policy is not null then r.at end,
             case when t.policy is not null then r.at + interval '24 hours' end,
             case when t.policy is not null then r.at + interval '72 hours' end,
             case when n.status not in ('reported') then r.at + interval '3 hours' end,
             case when n.status in ('completed', 'closed') then r.at + interval '2 days' end,
             case when n.status = 'closed' then r.at + interval '3 days' end,
             case when n.status = 'closed' then 'landlord' end,
             case when n.status = 'closed' then 'GHS' end,
             case when n.status = 'closed' then 250 end,
             case when n.status = 'cancelled' then 'Duplicate' end,
             case when n.status = 'awaiting_approval' then 'pending' else 'not_required' end, null, null,
             case when n.status = 'on_hold' then 'Waiting for parts' end
        from n
        join u on u.k = n.n % ${PROPERTIES * UNITS_PER_PROPERTY}
        cross join lateral (select now() - make_interval(mins => (${ORDERS} - n.n) * 10) as at) r
        cross join lateral (select case when n.status = 'reported' and n.n % 20 < 10 then null::uuid
                                        when n.n % 3 = 0 then ${policy('urgent')}::uuid else ${policy('routine')}::uuid end as policy,
                                   case when n.status = 'reported' and n.n % 20 < 10 then null
                                        when n.n % 3 = 0 then 'urgent' else 'routine' end as priority) t`.execute(tx);
    await sql`
      insert into maintenance_status_history (company_id, request_id, from_status, to_status, changed_at, changed_by)
      select r.company_id, r.id, s.from_status, s.to_status, r.reported_at + s.after, ${ownerMembership}::uuid
        from maintenance_requests r
       cross join (values (null::text, 'reported', interval '0'), ('reported', 'assigned', interval '1 hour'), ('assigned', 'in_progress', interval '2 hours')) as s (from_status, to_status, after)
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'}`.execute(tx);
    await sql`
      insert into maintenance_updates (company_id, request_id, body, visibility, author_membership_id, created_at)
      select r.company_id, r.id, v.body, v.visibility, ${ownerMembership}::uuid, r.reported_at + interval '1 hour'
        from maintenance_requests r
       cross join (values ('Called the supplier', 'internal'), ('Visit booked', 'tenant')) as v (body, visibility)
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'}`.execute(tx);
    await sql`
      insert into maintenance_assignments (company_id, request_id, assignee_membership_id, status, assigned_by)
      select r.company_id, r.id, case when substr(r.reference, length(${prefix}) + 4)::int % 10 = 0 then ${techMembership}::uuid else ${ownerMembership}::uuid end, 'active', ${ownerMembership}::uuid
        from maintenance_requests r
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'} and r.status in ('assigned', 'in_progress', 'on_hold', 'awaiting_approval')`.execute(tx);
  });
}

describe('maintenance performance (100,000 work orders)', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Awaited<ReturnType<Fixtures['company']>>;
  let second: Awaited<ReturnType<Fixtures['company']>>;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    second = await fx.company();
    const pm = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] });
    const tech = await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] });
    const tech2 = await fx.member(second.companyId, { roleKey: 'maintenance_staff', officeIds: [second.officeId] });
    const authTime = Math.floor(Date.now() / 1000);
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['pm', pm.userId, company.companyId],
      ['tech', tech.userId, company.companyId],
      ['second', second.ownerUserId, second.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m1-perf-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m1-perf-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime });
    }
    const admin = createKysely(inject('databaseUrls').admin, 1, 'estatepro-m1-perf-seed');
    try {
      await seed(admin, company.companyId, company.officeId, company.ownerMembershipId, tech.membershipId, 'M1A');
      await seed(admin, second.companyId, second.officeId, second.ownerMembershipId, tech2.membershipId, 'M1B');
      await sql`vacuum (analyze) properties, units, maintenance_requests, maintenance_status_history, maintenance_updates, maintenance_assignments`.execute(admin);
      await settleDatabase(admin);
    } finally {
      await admin.destroy();
    }
  }, 900_000);

  afterAll(async () => {
    const admin = createKysely(inject('databaseUrls').admin, 1, 'estatepro-m1-perf-cleanup');
    try {
      await admin.transaction().execute(async (tx) => {
        await sql`set local session_replication_role = replica`.execute(tx);
        for (const id of [company.companyId, second.companyId]) {
          for (const table of ['maintenance_assignments', 'maintenance_updates', 'maintenance_status_history', 'maintenance_work_logs', 'maintenance_quotes', 'audit_logs', 'outbox_events']) {
            await sql`delete from ${sql.table(table)} where company_id = ${id}::uuid`.execute(tx);
          }
          await sql`update units set availability_request_id = null where company_id = ${id}::uuid`.execute(tx);
          await sql`delete from maintenance_requests where company_id = ${id}::uuid`.execute(tx);
        }
      });
      await sql`vacuum analyze maintenance_requests, maintenance_status_history, maintenance_updates, maintenance_assignments`.execute(admin);
      await settleDatabase(admin);
    } finally {
      await admin.destroy();
    }
    await fx.close();
    await t.close();
  }, 900_000);

  it(`answers work-order requests at p95 under ${TARGET_P95_MS} ms`, async () => {
    const counts = await sql<{ orders: number; open: number; history: number; updates: number }>`
      select count(*)::int as orders, count(*) filter (where status not in ('closed', 'cancelled'))::int as open,
             (select count(*)::int from maintenance_status_history where company_id = ${company.companyId}::uuid) as history,
             (select count(*)::int from maintenance_updates where company_id = ${company.companyId}::uuid) as updates
        from maintenance_requests where company_id = ${company.companyId}::uuid`.execute(fx.db);
    expect(counts.rows[0]).toEqual({ orders: ORDERS, open: OPEN, history: ORDERS * 3, updates: ORDERS * 2 });

    const samples: number[] = [];
    const byKind = new Map<string, number[]>();
    let slowest = { ms: 0, label: '' };
    const time = async <T>(label: string, run: () => Promise<T>): Promise<T> => {
      const started = performance.now();
      const result = await run();
      const elapsed = performance.now() - started;
      samples.push(elapsed);
      const kind = label.split(' ')[0]!;
      byKind.set(kind, [...(byKind.get(kind) ?? []), elapsed]);
      if (elapsed > slowest.ms) slowest = { ms: elapsed, label };
      return result;
    };
    const companyOf = (who: string) => (who === 'second' ? second.companyId : company.companyId);
    const http = (who: string) => ({
      get: (path: string) => t.http.get(path).auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyOf(who)).expect(200),
      post: (path: string, body: object, status: number, version?: number) => {
        const req = t.http.post(path).auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyOf(who));
        return (version === undefined ? req : req.set('If-Match', `"${version}"`)).send(body).expect(status);
      },
    });
    const sample = await sql<{ id: string; propertyId: string; unitId: string }>`
      select r.id, r.property_id as "propertyId", r.unit_id as "unitId" from maintenance_requests r
       where r.company_id = ${company.companyId}::uuid and r.status = 'in_progress' order by r.reference limit 3`.execute(fx.db);

    for (let run = 0; run < 3; run += 1) {
      const row = sample.rows[run]!;
      const open = await time('list owner', () => http('owner').get('/api/v1/work-orders?limit=50&filter[open]=true'));
      expect(open.body.data).toHaveLength(50);
      await time('all owner', () => http('owner').get('/api/v1/work-orders?limit=50'));
      await time('next owner', () => http('owner').get(`/api/v1/work-orders?limit=50&filter[open]=true&cursor=${open.body.page.nextCursor}`));
      await time('closed owner', () => http('owner').get('/api/v1/work-orders?limit=50&filter[open]=false&sort=-reportedAt'));
      await time('list pm', () => http('pm').get('/api/v1/work-orders?limit=50&filter[open]=true'));
      await time('untriaged pm', () => http('pm').get('/api/v1/work-orders?limit=100&filter[queue]=untriaged'));
      await time('unassigned pm', () => http('pm').get('/api/v1/work-orders?limit=100&filter[queue]=unassigned'));
      await time('breaching pm', () => http('pm').get('/api/v1/work-orders?limit=100&filter[queue]=breaching'));
      await time('approval pm', () => http('pm').get('/api/v1/work-orders?limit=100&filter[queue]=awaiting_approval'));
      await time('search pm', () => http('pm').get(`/api/v1/work-orders?limit=50&q=${encodeURIComponent('M1AWO-9999')}`));
      await time('unit pm', () => http('pm').get(`/api/v1/work-orders?limit=50&filter[unitId]=${row.unitId}`));
      await time('jobs tech', () => http('tech').get('/api/v1/work-orders?limit=50&filter[open]=true'));
      await time('record pm', () => http('pm').get(`/api/v1/work-orders/${row.id}`));
      await time('updates pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/updates`));
      await time('history pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/history`));
      await time('settings pm', () => http('pm').get('/api/v1/settings/maintenance'));
      await time('list second', () => http('second').get('/api/v1/work-orders?limit=50&filter[open]=true'));
    }
    // Writes: report, triage (business hours with working hours set), post an update, cancel.
    await t.http
      .put('/api/v1/settings/maintenance')
      .auth(tokens['owner']!, { type: 'bearer' })
      .set('X-Company-Id', company.companyId)
      .send({ workingHours: [{ officeId: company.officeId, hours: { mon: { start: '08:00', end: '17:00' }, tue: { start: '08:00', end: '17:00' }, wed: { start: '08:00', end: '17:00' }, thu: { start: '08:00', end: '17:00' }, fri: { start: '08:00', end: '17:00' } } }] })
      .expect(200);
    for (let run = 0; run < 3; run += 1) {
      const row = sample.rows[run]!;
      const reported = await time('report pm', () =>
        http('pm').post('/api/v1/work-orders', { propertyId: row.propertyId, unitId: row.unitId, reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'plumbing', title: 'Leak', description: 'Leak under the sink' }, 201));
      expect(reported.body.possibleDuplicates.length).toBeGreaterThanOrEqual(0);
      const triaged = await time('triage pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/triage`, { priorityCode: 'routine' }, 200, reported.body.version as number));
      expect(triaged.body.priority.code).toBe('routine');
      await time('update pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/updates`, { body: 'Plumber booked', visibility: 'tenant' }, 201));
      // The first tenant update recorded the first response, so the version moved on.
      const current = await http('pm').get(`/api/v1/work-orders/${reported.body.id}`);
      await time('cancel pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/cancel`, { reason: 'Measured and cancelled' }, 200, current.body.version as number));
    }

    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
    const kinds = [...byKind.entries()].map(([kind, values]) => `${kind} ${Math.max(...values).toFixed(0)}`).join(', ');
    console.info(
      `maintenance: ${ORDERS} work orders (${OPEN} open), ${ORDERS * 3} history rows, ${ORDERS * 2} updates per company, two companies; ${samples.length} requests, ` +
        `median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, slowest ${slowest.ms.toFixed(0)} ms (${slowest.label}); max by kind: ${kinds}`,
    );
    expect(p95).toBeLessThan(TARGET_P95_MS);
  }, 900_000);
});
