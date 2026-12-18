import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createKysely, type Db } from '../src/database/database.module.js';
import { createWorker } from '../src/worker/create-worker.js';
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
 * M2 adds per company: 500 suppliers (400 with insurance on file, valid,
 * expiring or lapsed), one active supplier job in ten, a completed supplier
 * assignment on one closed job in four, two quotes per open job (40,000), and a
 * management agreement with an approval limit on half the properties.
 * Measured (M2): the supplier list and its insurance filter, a job's quotes
 * and assignments, and the writes (assign, reassign to a supplier, add and
 * accept a quote, ask the landlord, record the written decision).
 * M3 adds per company: a work log on every started or finished job (about
 * 82,000) and a photo on every job in progress (4,000). Measured (M3): a
 * job's work logs and photos, and the writes on a let unit (start, hold,
 * resume, record work, add a photo, complete, reopen, complete again, close
 * with the tenant's recharge).
 * M4 adds per company: a planned-maintenance schedule on every property
 * (2,000), all due to raise their work order. Measured (M4): the schedule list
 * and a schedule in the API set; and, apart, the daily planned-maintenance
 * job (2,000 work orders raised, then an idempotent re-run) and the SLA-breach
 * job over the open work orders, each within 60 s (readiness §10).
 * M7 adds no data. Measured (M7): the maintenance dashboard (MD-1) as owner
 * (all) and property manager (office), with a priority filter, and the
 * at-risk queue its SLA figure opens.
 */
const PROPERTIES = 2_000;
const UNITS_PER_PROPERTY = 10;
const ORDERS = 100_000;
const OPEN = 20_000;
const TARGET_P95_MS = 1_000;
const SUPPLIERS = 500;
const JOB_BUDGET_MS = 60_000;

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
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'} and r.status in ('assigned', 'in_progress', 'on_hold', 'awaiting_approval')
         and substr(r.reference, length(${prefix}) + 4)::int % 10 <> 5`.execute(tx);

    // M2: suppliers, their insurance, supplier jobs, quotes and management agreements.
    await sql`
      insert into contacts (company_id, contact_type, display_name)
      select ${companyId}::uuid, 'person', ${prefix} || ' Supplier ' || lpad(g::text, 4, '0') from generate_series(1, ${SUPPLIERS}) g`.execute(tx);
    await sql`
      insert into contact_relationships (company_id, contact_id, relationship_type, status)
      select company_id, id, 'supplier', 'active' from contacts where company_id = ${companyId}::uuid and display_name like ${prefix + ' Supplier %'}`.execute(tx);
    // Supplier k (1..500): k % 5 = 0 has none on file; else expiry by k % 4: lapsed, expiring, valid, valid.
    await sql`
      with s as (select id, substr(display_name, length(${prefix}) + 11)::int as k from contacts where company_id = ${companyId}::uuid and display_name like ${prefix + ' Supplier %'}),
      d as (
        insert into documents (company_id, title, document_type_code, category, expires_on)
        select ${companyId}::uuid, 'Insurance ' || s.k, 'insurance', 'compliance',
               current_date + (case s.k % 4 when 0 then -30 when 1 then 10 else 300 end)
          from s where s.k % 5 <> 0
        returning id, title),
      v as (
        insert into document_versions (company_id, document_id, version_no, file_name, mime_type, size_bytes, checksum_sha256, storage_key, scan_status, scanned_at)
        select ${companyId}::uuid, d.id, 1, 'policy.pdf', 'application/pdf', 1000, sha256(d.id::text::bytea), 'perf/' || d.id, 'clean', now() from d
        returning id)
      select count(*) from v`.execute(tx);
    // A statement does not see rows its own CTEs inserted, so the current version is set separately.
    await sql`
      update documents d set current_version_id = v.id from document_versions v
       where v.document_id = d.id and d.company_id = ${companyId}::uuid and d.document_type_code = 'insurance' and d.current_version_id is null`.execute(tx);
    await sql`
      insert into document_links (company_id, document_id, entity_type, entity_id)
      select ${companyId}::uuid, d.id, 'contact', s.id
        from documents d join contacts s on s.company_id = d.company_id and s.display_name = ${prefix} || ' Supplier ' || lpad(substr(d.title, 11), 4, '0')
       where d.company_id = ${companyId}::uuid and d.document_type_code = 'insurance'`.execute(tx);
    await sql`
      with s as (select id, row_number() over (order by display_name) - 1 as k from contacts where company_id = ${companyId}::uuid and display_name like ${prefix + ' Supplier %'})
      insert into maintenance_assignments (company_id, request_id, supplier_contact_id, status, assigned_by, ended_at, assigned_at)
      select r.company_id, r.id, s.id, case when r.status = 'closed' then 'completed' else 'active' end, ${ownerMembership}::uuid,
             case when r.status = 'closed' then r.reported_at + interval '2 days' end, r.reported_at + interval '1 hour'
        from maintenance_requests r
        join s on s.k = substr(r.reference, length(${prefix}) + 4)::int % ${SUPPLIERS}
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'}
         and ((r.status in ('assigned', 'in_progress', 'on_hold', 'awaiting_approval') and substr(r.reference, length(${prefix}) + 4)::int % 10 = 5)
           or (r.status = 'closed' and substr(r.reference, length(${prefix}) + 4)::int % 4 = 0))`.execute(tx);
    await sql`
      with s as (select id, row_number() over (order by display_name) - 1 as k from contacts where company_id = ${companyId}::uuid and display_name like ${prefix + ' Supplier %'})
      insert into maintenance_quotes (company_id, request_id, supplier_contact_id, currency_code, amount, tax_amount, status)
      select r.company_id, r.id, s.id, 'GHS', 400 + q * 150, 0, case when r.status = 'awaiting_approval' and q = 1 then 'accepted' else 'submitted' end
        from maintenance_requests r
       cross join generate_series(1, 2) q
        join s on s.k = (substr(r.reference, length(${prefix}) + 4)::int + q) % ${SUPPLIERS}
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'} and r.status not in ('closed', 'cancelled')`.execute(tx);
    await sql`
      insert into contacts (company_id, contact_type, display_name)
      select ${companyId}::uuid, 'person', ${prefix} || ' Landlord ' || g from generate_series(1, ${PROPERTIES / 2}) g`.execute(tx);
    await sql`
      with p as (select id, substr(reference, length(${prefix}) + 3)::int as n from properties where company_id = ${companyId}::uuid and reference like ${prefix + 'P-%'}),
      l as (select id, substr(display_name, length(${prefix}) + 11)::int as n from contacts where company_id = ${companyId}::uuid and display_name like ${prefix + ' Landlord %'})
      insert into management_agreements (company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code, fee_basis, fee_fixed_amount, start_date, expense_approval_limit)
      select ${companyId}::uuid, ${prefix} || 'MA-' || p.n, l.id, p.id, 'fully_managed', 'active', 'GHS', 'one_off', 100, date '2024-01-01', 1000
        from p join l on l.n * 2 = p.n`.execute(tx);

    // M3: work logs on started and finished jobs; a photo on every job in progress.
    await sql`
      insert into maintenance_work_logs (company_id, request_id, labour_minutes, labour_cost, currency_code, cost, materials, notes, recorded_by, created_at)
      select r.company_id, r.id, 60, 50, 'GHS', 110, '[{"description": "Part", "quantity": "1", "unitCost": "60.00"}]'::jsonb, 'Work done', ${ownerMembership}::uuid, r.reported_at + interval '4 hours'
        from maintenance_requests r
       where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'} and r.status in ('in_progress', 'on_hold', 'completed', 'closed')`.execute(tx);
    await sql`
      insert into documents (company_id, title, document_type_code, category)
      select ${companyId}::uuid, 'Photo ' || r.reference, 'maintenance_photo', 'media'
        from maintenance_requests r where r.company_id = ${companyId}::uuid and r.reference like ${prefix + 'WO-%'} and r.status = 'in_progress'`.execute(tx);
    await sql`
      insert into document_versions (company_id, document_id, version_no, file_name, mime_type, size_bytes, checksum_sha256, storage_key, scan_status, scanned_at)
      select d.company_id, d.id, 1, 'photo.jpg', 'image/jpeg', 1000, sha256(d.id::text::bytea), 'perf/' || d.id, 'clean', now()
        from documents d where d.company_id = ${companyId}::uuid and d.document_type_code = 'maintenance_photo'`.execute(tx);
    await sql`
      update documents d set current_version_id = v.id from document_versions v
       where v.document_id = d.id and d.company_id = ${companyId}::uuid and d.document_type_code = 'maintenance_photo' and d.current_version_id is null`.execute(tx);
    await sql`
      with p as (select d.id as document_id, r.id as request_id from documents d
                   join maintenance_requests r on r.company_id = d.company_id and r.reference = substr(d.title, 7)
                  where d.company_id = ${companyId}::uuid and d.document_type_code = 'maintenance_photo')
      , l as (insert into document_links (company_id, document_id, entity_type, entity_id)
              select ${companyId}::uuid, document_id, 'maintenance_request', request_id from p returning document_id)
      insert into maintenance_request_documents (company_id, request_id, document_id, stage, caption, created_by)
      select ${companyId}::uuid, request_id, document_id, 'before', 'As found', ${ownerMembership}::uuid from p`.execute(tx);

    // M4: a schedule per property, every three months, all within their lead time today.
    await sql`
      insert into planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on, lead_time_days, priority_code, created_by)
      select ${companyId}::uuid, p.id, 'Service ' || p.reference, 'electrical', 'FREQ=MONTHLY;INTERVAL=3',
             current_date + (substr(p.reference, length(${prefix}) + 3)::int % 7), current_date + (substr(p.reference, length(${prefix}) + 3)::int % 7), 14, 'planned', ${ownerMembership}::uuid
        from properties p where p.company_id = ${companyId}::uuid and p.reference like ${prefix + 'P-%'}`.execute(tx);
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
      await sql`vacuum (analyze) properties, units, maintenance_requests, maintenance_status_history, maintenance_updates, maintenance_assignments,
                maintenance_quotes, contacts, contact_relationships, documents, document_versions, document_links, management_agreements,
                maintenance_work_logs, maintenance_request_documents, planned_maintenance`.execute(admin);
      await settleDatabase(admin);
    } finally {
      await admin.destroy();
    }

    // M5: the landlord of the first management agreement and the tenant of a let unit sign in to the portals.
    const agreement = await fx.db.selectFrom('managementAgreements').select(['landlordContactId', 'propertyId']).where('companyId', '=', company.companyId).orderBy('reference').executeTakeFirstOrThrow();
    const unit = await fx.db.selectFrom('units').select('id').where('propertyId', '=', agreement.propertyId).orderBy('reference').executeTakeFirstOrThrow();
    const tenantContact = await fx.db.insertInto('contacts').values({ companyId: company.companyId, contactType: 'person', displayName: 'Portal tenant' }).returning('id').executeTakeFirstOrThrow();
    const lease = await fx.db
      .insertInto('leases')
      .values({ companyId: company.companyId, reference: `LSE-M5P-${fx.uniqueSuffix()}`, unitId: unit.id, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2024-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.insertInto('leaseParties').values({ companyId: company.companyId, leaseId: lease.id, contactId: tenantContact.id, partyRole: 'tenant', isPrimary: true }).execute();
    const linker = createKysely(inject('databaseUrls').admin, 1, 'estatepro-m5-perf-seed');
    try {
      await linker.transaction().execute(async (tx) => {
        await sql`set local session_replication_role = replica`.execute(tx);
        await sql`update maintenance_requests set lease_id = ${lease.id}::uuid where unit_id = ${unit.id}::uuid`.execute(tx);
        // The seed gives the technician no running job: 300 of the active assignments become theirs (a heavy workload; the list shows 200).
        await sql`
          update maintenance_assignments set assignee_membership_id = ${tech.membershipId}::uuid
           where id in (select id from maintenance_assignments where company_id = ${company.companyId}::uuid and status = 'active' order by id limit 300)`.execute(tx);
      });
    } finally {
      await linker.destroy();
    }
    for (const [name, roleKey, contactId] of [['landlord', 'landlord', agreement.landlordContactId], ['tenant', 'tenant', tenantContact.id]] as const) {
      const user = await fx.db.insertInto('users').values({ email: `m5-perf-${name}-${fx.uniqueSuffix()}@portal.test`, displayName: name, status: 'active' }).returning('id').executeTakeFirstOrThrow();
      const role = await fx.db.selectFrom('roles').select('id').where('key', '=', roleKey).where('companyId', 'is', null).executeTakeFirstOrThrow();
      await fx.db.insertInto('companyMemberships').values({ companyId: company.companyId, userId: user.id, roleId: role.id, membershipType: 'portal', contactId, status: 'active', mfaRequired: roleKey === 'landlord' }).execute();
      await fx.linkIdentity(user.id, `m5-perf-${name}-${company.companyId}`);
      tokens[name] = await t.idp.token({ sub: `m5-perf-${name}-${company.companyId}`, amr: ['pwd', 'mfa'], authTime });
    }
  }, 900_000);

  afterAll(async () => {
    const admin = createKysely(inject('databaseUrls').admin, 1, 'estatepro-m1-perf-cleanup');
    try {
      await admin.transaction().execute(async (tx) => {
        await sql`set local session_replication_role = replica`.execute(tx);
        for (const id of [company.companyId, second.companyId]) {
          await sql`delete from rent_charges where company_id = ${id}::uuid and maintenance_request_id is not null`.execute(tx);
          for (const table of ['maintenance_request_documents', 'maintenance_assignments', 'maintenance_updates', 'maintenance_status_history', 'maintenance_work_logs', 'maintenance_quotes', 'audit_logs', 'outbox_events']) {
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
      // M2 reads
      const suppliers = await time('suppliers pm', () => http('pm').get('/api/v1/suppliers?limit=50'));
      expect(suppliers.body.data).toHaveLength(50);
      await time('suppliers-next pm', () => http('pm').get(`/api/v1/suppliers?limit=50&cursor=${suppliers.body.page.nextCursor}`));
      await time('insurance pm', () => http('pm').get('/api/v1/suppliers?limit=50&filter[insurance]=expired,expiring'));
      await time('supplier-search pm', () => http('pm').get(`/api/v1/suppliers?limit=50&q=${encodeURIComponent('Supplier 04')}`));
      const quotes = await time('quotes pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/quotes`));
      expect(quotes.body).toHaveLength(2);
      await time('assignments pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/assignments`));
      // M3 reads
      const logs = await time('work-logs pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/work-logs`));
      expect(logs.body).toHaveLength(1);
      const photos = await time('photos pm', () => http('pm').get(`/api/v1/work-orders/${row.id}/photos`));
      expect(photos.body).toHaveLength(1);
      // M4 reads
      const planned = await time('planned pm', () => http('pm').get('/api/v1/planned-maintenance?limit=50'));
      expect(planned.body.data).toHaveLength(50);
      await time('planned-one pm', () => http('pm').get(`/api/v1/planned-maintenance/${planned.body.data[run].id}`));
      await time('breached pm', () => http('pm').get('/api/v1/work-orders?limit=50&filter[breached]=false&filter[open]=true'));
      // M5 reads: the portals and the technician's jobs.
      const mine = await time('portal-list tenant', () => http('tenant').get('/api/v1/portal/tenant/repairs?limit=20'));
      expect(mine.body.data.length).toBeGreaterThan(0);
      await time('portal-record tenant', () => http('tenant').get(`/api/v1/portal/tenant/repairs/${mine.body.data[run % mine.body.data.length].id}`));
      const theirs = await time('portal-list landlord', () => http('landlord').get('/api/v1/portal/landlord/repairs?limit=20'));
      expect(theirs.body.data).toHaveLength(20);
      await time('portal-record landlord', () => http('landlord').get(`/api/v1/portal/landlord/repairs/${theirs.body.data[run].id}`));
      await time('approvals landlord', () => http('landlord').get('/api/v1/portal/landlord/approvals'));
      const jobs = await time('my-jobs tech', () => http('tech').get('/api/v1/me/jobs'));
      expect(jobs.body.jobs).toHaveLength(200);
      await time('my-job tech', () => http('tech').get(`/api/v1/me/jobs/${jobs.body.jobs[run].id}`));
      // M7: the maintenance dashboard (MD-1) and the at-risk queue it opens.
      const board = await time('dashboard owner', () => http('owner').get('/api/v1/dashboards/maintenance'));
      expect(board.body.performance.days).toBe(90);
      await time('dashboard pm', () => http('pm').get('/api/v1/dashboards/maintenance'));
      await time('dashboard-filtered pm', () => http('pm').get('/api/v1/dashboards/maintenance?priority=urgent'));
      await time('at-risk pm', () => http('pm').get('/api/v1/work-orders?limit=50&filter[queue]=at_risk'));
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

    // M2 writes on a property under a management agreement (limit 1,000): assign, reassign to an insured supplier, quote, accept, ask, decide.
    const managed = await sql<{ propertyId: string; unitId: string }>`
      select p.id as "propertyId", u.id as "unitId" from management_agreements m join properties p on p.id = m.property_id join units u on u.property_id = p.id
       where m.company_id = ${company.companyId}::uuid order by m.reference, u.reference limit 3`.execute(fx.db);
    const insured = await sql<{ id: string }>`
      select c.id from contacts c join document_links k on k.entity_type = 'contact' and k.entity_id = c.id join documents d on d.id = k.document_id
       where c.company_id = ${company.companyId}::uuid and d.document_type_code = 'insurance' and d.expires_on > current_date + 60 order by c.display_name limit 2`.execute(fx.db);
    const techId = (await fx.db.selectFrom('companyMemberships as m').innerJoin('roles as r', 'r.id', 'm.roleId').select('m.id').where('m.companyId', '=', company.companyId).where('r.key', '=', 'maintenance_staff').executeTakeFirstOrThrow()).id;
    for (let run = 0; run < 3; run += 1) {
      const place = managed.rows[run]!;
      const reported = await http('pm').post('/api/v1/work-orders', { propertyId: place.propertyId, unitId: place.unitId, reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'plumbing', title: 'Burst pipe', description: 'Water in the hall' }, 201);
      const triaged = await http('pm').post(`/api/v1/work-orders/${reported.body.id}/triage`, { priorityCode: 'urgent' }, 200, reported.body.version as number);
      const assigned = await time('assign pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/assignments`, { membershipId: techId }, 200, triaged.body.version as number));
      const reassigned = await time('reassign pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/assignments`, { supplierContactId: insured.rows[0]!.id }, 200, assigned.body.version as number));
      expect(reassigned.body.activeAssignment.kind).toBe('supplier');
      const quoted = await time('quote pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/quotes`, { supplierContactId: insured.rows[1]!.id, amount: { amount: '1800.00', currency: 'GHS' } }, 201));
      await time('accept pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/quotes/${quoted.body[0].id}/accept`, {}, 200));
      const before = await http('pm').get(`/api/v1/work-orders/${reported.body.id}`);
      expect(before.body.approval).toMatchObject({ required: true, reason: 'above-limit' });
      const asked = await time('ask pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/approval-requests`, {}, 200, before.body.version as number));
      const evidence = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: 'Landlord email', documentTypeCode: 'approval_evidence', category: 'correspondence' }).returning('id').executeTakeFirstOrThrow();
      const version = await fx.db
        .insertInto('documentVersions')
        .values({ companyId: company.companyId, documentId: evidence.id, versionNo: 1, fileName: 'email.pdf', mimeType: 'application/pdf', sizeBytes: '10', checksumSha256: Buffer.alloc(32, run), storageKey: `perf/${evidence.id}`, scanStatus: 'clean', scannedAt: new Date() })
        .returning('id')
        .executeTakeFirstOrThrow();
      await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', evidence.id).execute();
      await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: evidence.id, entityType: 'maintenance_request', entityId: reported.body.id }).execute();
      const decided = await time('decide pm', () => http('pm').post(`/api/v1/work-orders/${reported.body.id}/approval`, { decision: 'approved', documentId: evidence.id }, 200, asked.body.version as number));
      expect(decided.body.approval).toMatchObject({ status: 'approved', cleared: true });
    }

    // M3 writes on a let unit of a property without an agreement: start, hold, resume, record work, add a photo, complete,
    // reopen ("not fixed"), complete again, close with the tenant's recharge (the owner manages rent).
    const letUnits = await sql<{ propertyId: string; unitId: string }>`
      select p.id as "propertyId", u.id as "unitId" from properties p join units u on u.property_id = p.id
       where p.company_id = ${company.companyId}::uuid and p.reference like 'M1AP-%'
         and not exists (select 1 from management_agreements m where m.property_id = p.id)
       order by p.reference, u.reference limit 3`.execute(fx.db);
    for (let run = 0; run < 3; run += 1) {
      const place = letUnits.rows[run]!;
      await fx.db
        .insertInto('leases')
        .values({ companyId: company.companyId, reference: `LSE-M3P-${fx.uniqueSuffix()}`, unitId: place.unitId, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2026-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
        .execute();
      const reported = await http('owner').post('/api/v1/work-orders', { propertyId: place.propertyId, unitId: place.unitId, reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'plumbing', title: 'Blocked drain', description: 'Kitchen drain blocked' }, 201);
      const triaged = await http('owner').post(`/api/v1/work-orders/${reported.body.id}/triage`, { priorityCode: 'urgent' }, 200, reported.body.version as number);
      const assigned = await http('owner').post(`/api/v1/work-orders/${reported.body.id}/assignments`, { membershipId: techId }, 200, triaged.body.version as number);
      const id = reported.body.id as string;
      let version = (await time('start owner', () => http('owner').post(`/api/v1/work-orders/${id}/start`, {}, 200, assigned.body.version as number))).body.version as number;
      version = (await time('hold owner', () => http('owner').post(`/api/v1/work-orders/${id}/hold`, { reason: 'Waiting for a part' }, 200, version))).body.version as number;
      version = (await time('resume owner', () => http('owner').post(`/api/v1/work-orders/${id}/resume`, {}, 200, version))).body.version as number;
      await time('log owner', () => http('owner').post(`/api/v1/work-orders/${id}/work-logs`, { labourMinutes: 30, labourCost: '40.00', currency: 'GHS', materials: [{ description: 'Rod', quantity: '1', unitCost: '20.00' }] }, 201));
      const image = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: 'After', documentTypeCode: 'maintenance_photo', category: 'media' }).returning('id').executeTakeFirstOrThrow();
      const imageVersion = await fx.db
        .insertInto('documentVersions')
        .values({ companyId: company.companyId, documentId: image.id, versionNo: 1, fileName: 'after.jpg', mimeType: 'image/jpeg', sizeBytes: '10', checksumSha256: Buffer.alloc(32, 7 + run), storageKey: `perf/${image.id}`, scanStatus: 'clean', scannedAt: new Date() })
        .returning('id')
        .executeTakeFirstOrThrow();
      await fx.db.updateTable('documents').set({ currentVersionId: imageVersion.id }).where('id', '=', image.id).execute();
      await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: image.id, entityType: 'maintenance_request', entityId: id }).execute();
      await time('photo owner', () => http('owner').post(`/api/v1/work-orders/${id}/photos`, { documentId: image.id, stage: 'after' }, 201));
      version = (await http('owner').get(`/api/v1/work-orders/${id}`)).body.version as number;
      version = (await time('complete owner', () => http('owner').post(`/api/v1/work-orders/${id}/complete`, { note: 'Cleared the drain' }, 200, version))).body.version as number;
      version = (await time('reopen owner', () => http('owner').post(`/api/v1/work-orders/${id}/reopen`, { reason: 'Blocked again' }, 200, version))).body.version as number;
      version = (await http('owner').post(`/api/v1/work-orders/${id}/complete`, { note: 'Replaced the trap' }, 200, version)).body.version as number;
      const closed = await time('close owner', () =>
        http('owner').post(`/api/v1/work-orders/${id}/close`, { actualCost: { amount: '60.00', currency: 'GHS' }, costResponsibility: 'tenant', recharge: { amount: '60.00' } }, 200, version));
      expect(closed.body.recharge).toMatchObject({ amount: { amount: '60.00' }, status: 'posted' });
    }

    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
    const kinds = [...byKind.entries()].map(([kind, values]) => `${kind} ${Math.max(...values).toFixed(0)}`).join(', ');
    console.info(
      `maintenance: ${ORDERS} work orders (${OPEN} open), ${ORDERS * 3} history rows, ${ORDERS * 2} updates, ${SUPPLIERS} suppliers, ${OPEN * 2} quotes, work logs and photos per company, two companies; ${samples.length} requests, ` +
        `median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, slowest ${slowest.ms.toFixed(0)} ms (${slowest.label}); max by kind: ${kinds}`,
    );
    expect(p95).toBeLessThan(TARGET_P95_MS);
  }, 900_000);

  it(`runs the daily planned-maintenance and SLA-breach jobs within ${JOB_BUDGET_MS / 1000} s for a company of that size`, async () => {
    const { worker, close } = createWorker(t.config, { info: () => undefined, warn: () => undefined, error: () => undefined }, { scheduleEveryMs: 0, jobTypes: [] });
    try {
      let started = performance.now();
      const planned = await worker.runPlannedMaintenance(company.companyId);
      const plannedMs = performance.now() - started;
      expect(planned).toEqual({ schedules: 2_000, raised: 2_000 });
      started = performance.now();
      const again = await worker.runPlannedMaintenance(company.companyId);
      const againMs = performance.now() - started;
      expect(again).toEqual({ schedules: 0, raised: 0 });
      started = performance.now();
      const breaches = await worker.runSlaBreaches(company.companyId);
      const breachMs = performance.now() - started;
      expect(breaches.flagged).toBeGreaterThan(10_000);
      const flagged = await sql<{ n: number }>`select count(*)::int as n from maintenance_requests where company_id = ${company.companyId}::uuid and (response_breached_at is not null or resolution_breached_at is not null)`.execute(fx.db);
      console.info(
        `maintenance jobs: planned ${planned.raised} work orders from ${planned.schedules} schedules in ${(plannedMs / 1000).toFixed(1)} s (re-run ${(againMs / 1000).toFixed(1)} s); ` +
          `SLA breaches ${breaches.flagged} recorded in ${(breachMs / 1000).toFixed(1)} s (${flagged.rows[0]!.n} work orders flagged)`,
      );
      expect(plannedMs).toBeLessThan(JOB_BUDGET_MS);
      expect(breachMs).toBeLessThan(JOB_BUDGET_MS);
    } finally {
      await close();
    }
  }, 900_000);
});
