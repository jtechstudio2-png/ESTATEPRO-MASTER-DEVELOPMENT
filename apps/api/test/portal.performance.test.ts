import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createKysely } from '../src/database/database.module.js';
import { createWorker } from '../src/worker/create-worker.js';
import type { Worker } from '../src/worker/worker.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';
import { dropCompanyBulk, settleDatabase } from './support/settle.js';

/**
 * The portals at scale (readiness report §10: API p95 under 1,000 ms; daily
 * jobs under 60 s) for one company: 20,000 active leases on 2,000 properties
 * owned by 200 landlords (10 properties, 100 units each), 13 monthly rent
 * charges per lease (260,000) with 12 paid (240,000 payments and
 * allocations), and 2,400 portal memberships (2,200 tenants, 200 landlords),
 * 200 of which have nothing left to see. Measured: the daily portal-access
 * job, the portal requests of tenants and landlords (home, lease, ledger,
 * receipt, property, documents), and staff requests on the same tables, which
 * now carry the restrictive contact-keyed policies of migration 0040.
 */
const PROPERTIES = 2_000;
const UNITS_PER_PROPERTY = 10;
const LEASES = PROPERTIES * UNITS_PER_PROPERTY;
const LANDLORDS = 200;
const TENANT_MEMBERS = 2_200;
const NOTHING_VISIBLE = 200;
const TARGET_P95_MS = 1_000;
const TARGET_JOB_MS = 60_000;
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe('portal performance (20,000 leases, 2,400 portal members)', () => {
  let t: TestApp;
  let fx: Fixtures;
  let worker: Worker;
  let closeWorker: () => Promise<void>;
  let company: Awaited<ReturnType<Fixtures['company']>>;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    ({ worker, close: closeWorker } = createWorker(t.config, silent, { scheduleEveryMs: 0, jobTypes: ['portal.access'] }));
    company = await fx.company();
    const c = company.companyId;
    const pm = await fx.member(c, { roleKey: 'property_manager', officeIds: [company.officeId] });
    const authTime = Math.floor(Date.now() / 1000);
    for (const [name, userId] of [['owner', company.ownerUserId], ['pm', pm.userId]] as const) {
      await fx.linkIdentity(userId, `l5-perf-${name}-${c}`);
      tokens[name] = await t.idp.token({ sub: `l5-perf-${name}-${c}`, amr: ['pwd', 'mfa'], authTime });
    }
    const type = await fx.db.selectFrom('propertyTypes').select('id').where('code', '=', 'apartment_building').where('companyId', 'is', null).executeTakeFirstOrThrow();

    const admin = createKysely(inject('databaseUrls').admin, 1, 'estatepro-l5-perf-seed');
    try {
      // Bulk seed with row triggers off (session_replication_role); the rules are covered by SQL suite 23.
      await admin.transaction().execute(async (tx) => {
        await sql`set local session_replication_role = replica`.execute(tx);
        await sql`
          with addr as (
            insert into addresses (company_id, country_code, address_line_1, locality, admin_area_1, formatted)
            select ${c}::uuid, 'GH', n || ' Portal Road', 'Accra', 'Greater Accra', n || ' Portal Road, Accra' from generate_series(1, ${PROPERTIES}) n
            returning id),
          numbered as (select id, row_number() over () as n from addr)
          insert into properties (company_id, reference, property_type_id, office_id, address_id, jurisdiction_code, timezone, name, created_by)
          select ${c}::uuid, 'L5P-' || n, ${type.id}::uuid, ${company.officeId}::uuid, id, 'GH', 'Africa/Accra', 'Portal court ' || n, ${company.ownerMembershipId}::uuid
            from numbered`.execute(tx);
        await sql`
          insert into units (company_id, property_id, reference, unit_label, bedrooms)
          select p.company_id, p.id, p.reference || '-U' || u, 'Flat ' || u, 2
            from properties p cross join generate_series(1, ${UNITS_PER_PROPERTY}) u where p.company_id = ${c}::uuid and p.reference like 'L5P-%'`.execute(tx);
        await sql`
          insert into contacts (company_id, reference, contact_type, display_name, office_id, primary_email)
          select ${c}::uuid, 'L5T-' || n, 'person', 'Tenant ' || n, ${company.officeId}::uuid, 'l5-tenant-' || n || '@portal.test' from generate_series(1, ${LEASES}) n
          union all
          select ${c}::uuid, 'L5L-' || n, 'person', 'Landlord ' || n, ${company.officeId}::uuid, 'l5-landlord-' || n || '@portal.test' from generate_series(1, ${LANDLORDS}) n`.execute(tx);
        // Landlord n owns properties n, n + 200, n + 400, ...
        await sql`
          insert into property_ownerships (company_id, property_id, owner_contact_id, effective_from, ownership_type)
          select p.company_id, p.id, o.id, date '2020-01-01', 'legal_owner'
            from properties p join contacts o on o.company_id = p.company_id and o.reference = 'L5L-' || ((substr(p.reference, 5)::int - 1) % ${LANDLORDS} + 1)
           where p.company_id = ${c}::uuid and p.reference like 'L5P-%'`.execute(tx);
        await sql`
          with u as (select u.id, row_number() over (order by u.reference) as n from units u where u.company_id = ${c}::uuid and u.reference like 'L5P-%')
          insert into leases (company_id, reference, unit_id, jurisdiction_code, lease_type, status, start_date, end_date,
                              currency_code, rent_amount, rent_frequency, rent_due_day, notice_period_days, signed_at, created_by)
          select ${c}::uuid, 'L5S-' || u.n, u.id, 'GH', 'fixed_term', 'active', date '2025-12-01', date '2027-11-30',
                 'GHS', 3000, 'monthly', 1, 30, now() - interval '400 days', ${company.ownerMembershipId}::uuid
            from u`.execute(tx);
        // The first NOTHING_VISIBLE tenants have no portal access on their lease: the job ends their membership.
        await sql`
          insert into lease_parties (company_id, lease_id, contact_id, party_role, is_primary, portal_access)
          select l.company_id, l.id, t.id, 'tenant', true, substr(l.reference, 5)::int > ${NOTHING_VISIBLE}
            from leases l join contacts t on t.company_id = l.company_id and t.reference = 'L5T-' || substr(l.reference, 5)
           where l.company_id = ${c}::uuid and l.reference like 'L5S-%'`.execute(tx);
        await sql`
          insert into rent_charges (company_id, lease_id, charge_type, description, period_start, period_end, due_date, currency_code, amount, status, source, posted_at)
          select l.company_id, l.id, 'rent', 'Rent ' || m::date, m::date, (m + interval '1 month' - interval '1 day')::date, m::date, 'GHS', l.rent_amount, 'posted', 'schedule', m
            from leases l cross join generate_series('2025-12-01'::date, '2026-12-01'::date, interval '1 month') m
           where l.company_id = ${c}::uuid and l.reference like 'L5S-%'`.execute(tx);
        const bank = await sql<{ id: string }>`insert into bank_accounts (company_id, name, account_purpose, country_code, currency_code)
          values (${c}::uuid, 'Client account', 'client_money', 'GH', 'GHS') returning id`.execute(tx);
        // Every charge but the latest is paid by its own payment.
        await sql`
          insert into payments (company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, value_date, status)
          select rc.company_id, 'L5R-' || rc.id, lp.contact_id, rc.lease_id, ${bank.rows[0]!.id}::uuid, 'bank_transfer', 'GHS', rc.total_amount, rc.due_date, rc.due_date, 'cleared'
            from rent_charges rc join lease_parties lp on lp.lease_id = rc.lease_id and lp.is_primary
           where rc.company_id = ${c}::uuid and rc.due_date < date '2026-12-01'`.execute(tx);
        await sql`
          insert into payment_allocations (company_id, payment_id, rent_charge_id, amount, allocated_on)
          select p.company_id, p.id, substr(p.reference, 5)::uuid, p.amount, p.received_on
            from payments p where p.company_id = ${c}::uuid and p.reference like 'L5R-%'`.execute(tx);
        // The maintained balances (migration 0038), as the triggers would have kept them.
        await sql`update rent_charges c set allocated_amount = a.amount from payment_allocations a where a.rent_charge_id = c.id and c.company_id = ${c}::uuid`.execute(tx);
        await sql`update payments p set allocated_amount = p.amount where p.company_id = ${c}::uuid and p.reference like 'L5R-%'`.execute(tx);
        await sql`insert into company_settings (company_id, office_id, key, value) values
                    (${c}::uuid, null, 'lettings.payment_instructions', jsonb_build_array(jsonb_build_object('bankAccountId', ${bank.rows[0]!.id}::text, 'text', 'Pay by bank transfer quoting the lease reference.')))`.execute(tx);
        // Portal users (one each) for 2,200 tenants and the 200 landlords.
        await sql`
          insert into users (email, display_name, status)
          select primary_email, display_name, 'active' from contacts
           where company_id = ${c}::uuid and ((reference like 'L5T-%' and substr(reference, 5)::int <= ${TENANT_MEMBERS}) or reference like 'L5L-%')`.execute(tx);
      });
      // Memberships with their guards on (the portal role, MFA for landlords).
      await sql`
        insert into company_memberships (company_id, user_id, role_id, membership_type, contact_id, status, mfa_required, joined_at)
        select ${c}::uuid, u.id, r.id, 'portal', k.id, 'active', r.key = 'landlord', now()
          from contacts k
          join users u on u.email = k.primary_email
          join roles r on r.company_id is null and r.key = case when k.reference like 'L5L-%' then 'landlord' else 'tenant' end
         where k.company_id = ${c}::uuid`.execute(admin);
      await sql`vacuum (analyze) properties, units, contacts, property_ownerships, leases, lease_parties, rent_charges, payments, payment_allocations, company_memberships`.execute(admin);
      await settleDatabase(admin);
    } finally {
      await admin.destroy();
    }

    // Sign-ins: three tenants (one with nothing visible any more) and three landlords.
    for (const reference of ['L5T-1001', 'L5T-1500', 'L5T-2200', 'L5L-7', 'L5L-99', 'L5L-200']) {
      const user = await fx.db
        .selectFrom('contacts as k')
        .innerJoin('users as u', 'u.email', 'k.primaryEmail')
        .select('u.id')
        .where('k.companyId', '=', c)
        .where('k.reference', '=', reference)
        .executeTakeFirstOrThrow();
      await fx.linkIdentity(user.id, `l5-perf-${reference}-${c}`);
      tokens[reference] = await t.idp.token({ sub: `l5-perf-${reference}-${c}`, amr: ['pwd', 'mfa'], authTime });
    }
  }, 900_000);

  afterAll(async () => {
    const admin = createKysely(inject('databaseUrls').admin, 1, 'estatepro-perf-cleanup');
    try {
      await sql`delete from company_memberships where company_id = ${company.companyId}::uuid and membership_type = 'portal'`.execute(admin).catch(() => undefined);
      await dropCompanyBulk(admin, company.companyId);
      await sql`delete from users where email like 'l5-%@portal.test'`.execute(admin).catch(() => undefined);
    } finally {
      await admin.destroy();
    }
    await closeWorker();
    await fx.close();
    await t.close();
  }, 900_000);

  it(`ends portal access in under ${TARGET_JOB_MS / 1000} s and answers portal and staff requests at p95 under ${TARGET_P95_MS} ms`, async () => {
    const c = company.companyId;
    const counts = await sql<{ leases: number; charges: number; payments: number; members: number }>`
      select (select count(*)::int from leases where company_id = ${c}::uuid) as leases,
             (select count(*)::int from rent_charges where company_id = ${c}::uuid) as charges,
             (select count(*)::int from payments where company_id = ${c}::uuid) as payments,
             (select count(*)::int from company_memberships where company_id = ${c}::uuid and membership_type = 'portal') as members`.execute(fx.db);
    expect(counts.rows[0]).toEqual({ leases: LEASES, charges: LEASES * 13, payments: LEASES * 12, members: TENANT_MEMBERS + LANDLORDS });

    const jobStarted = performance.now();
    const job = await worker.runPortalAccess(c);
    const jobMs = performance.now() - jobStarted;
    expect(job.ended).toBe(NOTHING_VISIBLE);
    const rerunStarted = performance.now();
    expect((await worker.runPortalAccess(c)).ended).toBe(0);
    const rerunMs = performance.now() - rerunStarted;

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
    const get = (who: string, path: string, status = 200) => t.http.get(path).auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', c).expect(status);

    for (const [run, tenant] of ['L5T-1001', 'L5T-1500', 'L5T-2200'].entries()) {
      const home = await time('tenant-home', () => get(tenant, '/api/v1/portal/tenant/home'));
      expect(home.body.leases).toHaveLength(1);
      const card = home.body.leases[0];
      expect(card.balance.amount).toBe('3000.00');
      expect(card.recentPayments).toHaveLength(5);
      await time('tenant-me', () => get(tenant, '/api/v1/portal/me'));
      await time('tenant-lease', () => get(tenant, `/api/v1/portal/tenant/leases/${card.id}`));
      const ledger = await time('tenant-ledger', () => get(tenant, `/api/v1/portal/tenant/leases/${card.id}/ledger`));
      expect(ledger.body.entries).toHaveLength(25);
      await time('tenant-receipt', () => get(tenant, `/api/v1/portal/tenant/payments/${card.recentPayments[run].id}/receipt`));
      await time('tenant-documents', () => get(tenant, '/api/v1/portal/documents'));
    }
    for (const landlord of ['L5L-7', 'L5L-99', 'L5L-200']) {
      const home = await time('landlord-home', () => get(landlord, '/api/v1/portal/landlord/home'));
      expect(home.body.properties).toHaveLength(PROPERTIES / LANDLORDS);
      expect(home.body.properties[0]).toMatchObject({ units: UNITS_PER_PROPERTY, let: UNITS_PER_PROPERTY, vacant: 0 });
      await time('landlord-me', () => get(landlord, '/api/v1/portal/me'));
      const property = await time('landlord-property', () => get(landlord, `/api/v1/portal/landlord/properties/${home.body.properties[0].id}`));
      expect(property.body.units).toHaveLength(UNITS_PER_PROPERTY);
      await time('landlord-documents', () => get(landlord, '/api/v1/portal/documents'));
    }
    const sample = await sql<{ leaseId: string; contactId: string; landlordId: string }>`
      select l.id as "leaseId", lp.contact_id as "contactId",
             (select o.owner_contact_id from property_ownerships o join units u on u.property_id = o.property_id where u.id = l.unit_id) as "landlordId"
        from leases l join lease_parties lp on lp.lease_id = l.id and lp.is_primary
       where l.company_id = ${c}::uuid and l.reference in ('L5S-3001', 'L5S-9001', 'L5S-15001')`.execute(fx.db);
    for (const row of sample.rows) {
      // Staff on the tables that now carry the restrictive portal policies.
      await time('staff-leases', () => get('pm', '/api/v1/leases?limit=50&sort=-startDate'));
      await time('staff-lease', () => get('pm', `/api/v1/leases/${row.leaseId}`));
      await time('staff-charges', () => get('pm', `/api/v1/rent-charges?filter[leaseId]=${row.leaseId}&filter[dueDate][gte]=2000-01-01&limit=50`));
      await time('staff-payments', () => get('owner', '/api/v1/payments?limit=50'));
      await time('staff-contacts', () => get('owner', '/api/v1/contacts?limit=50'));
      await time('staff-access', () => get('pm', `/api/v1/contacts/${row.contactId}/portal-access`));
      await time('staff-landlord-access', () => get('pm', `/api/v1/contacts/${row.landlordId}/portal-access`));
      // L6 contact Rent panel (X-C3): the tenant's balance across their leases.
      await time('staff-rent-balance', () => get('owner', `/api/v1/contacts/${row.contactId}/rent-balance`));
    }

    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
    const kinds = [...byKind.entries()].map(([kind, values]) => `${kind} ${Math.max(...values).toFixed(0)}`).join(', ');
    console.info(
      `portals: ${LEASES} leases, ${LEASES * 13} charges, ${LEASES * 12} payments, ${TENANT_MEMBERS + LANDLORDS} portal members; ` +
        `access job ended ${job.ended} in ${jobMs.toFixed(0)} ms, rerun ${rerunMs.toFixed(0)} ms; ${samples.length} requests, ` +
        `median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, slowest ${slowest.ms.toFixed(0)} ms (${slowest.label}); max by kind: ${kinds}`,
    );
    expect(jobMs).toBeLessThan(TARGET_JOB_MS);
    expect(p95).toBeLessThan(TARGET_P95_MS);
  }, 900_000);
});
