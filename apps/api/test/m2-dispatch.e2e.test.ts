import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8400000 + counter++).padStart(7, '0')}`;
const isoDate = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const ghs = (amount: string) => ({ amount, currency: 'GHS' });

/**
 * Phase 8 milestone M2: assignment to staff and suppliers (one active,
 * reassigning ends the earlier one, the first is the response), supplier
 * insurance and its override (P8-D7, W8-S6), visits, quotes, landlord
 * approval by the management agreement's limit (P8-D9) with the written
 * decision and its evidence (W8-S2) on the amount asked, documents of work
 * orders and suppliers, scopes, other companies, and erasure (ADR-009).
 */
describe('M2: assignment, quotes, supplier insurance and landlord approval', () => {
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
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  async function contact(name: string) {
    const res = await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  async function supplier(name = `Supplier ${randomUUID().slice(0, 6)}`) {
    const id = await contact(name);
    await fx.db.insertInto('contactRelationships').values({ companyId: company.companyId, contactId: id, relationshipType: 'supplier', status: 'active' }).execute();
    return id;
  }

  /** A clean document linked to a record, as the upload flow leaves it once scanned. */
  async function document(entityType: 'contact' | 'maintenance_request', entityId: string, typeCode: string, options: { expiresOn?: string; scan?: string } = {}) {
    const doc = await fx.db
      .insertInto('documents')
      .values({ companyId: company.companyId, title: `${typeCode} ${counter++}`, documentTypeCode: typeCode, category: typeCode === 'insurance' ? 'compliance' : 'correspondence', expiresOn: options.expiresOn ?? null })
      .returning('id')
      .executeTakeFirstOrThrow();
    const version = await fx.db
      .insertInto('documentVersions')
      .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'file.pdf', mimeType: 'application/pdf', sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: options.scan ?? 'clean', scannedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
    await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType, entityId }).execute();
    return doc.id;
  }

  async function insured(name?: string, expiresOn = isoDate(365)) {
    const id = await supplier(name);
    await document('contact', id, 'insurance', { expiresOn });
    return id;
  }

  /** A property in an office with two flats; flat 1 let. Optionally under a management agreement. */
  async function block(officeId: string, agreement?: { limit: string | null; unit?: 'flat1'; currency?: string; startDate?: string }) {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Dispatch Court ${counter}`, propertyTypeId: typeId, officeId,
        address: { countryCode: 'GH', addressLine1: `${counter++} Quote Street`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const units: string[] = [];
    for (const label of ['Flat 1', 'Flat 2']) units.push((await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: label, unitTypeId: flatType }).expect(201)).body.id);
    let landlordId: string | null = null;
    let agreementId: string | null = null;
    if (agreement) {
      landlordId = await contact(`Landlord ${randomUUID().slice(0, 6)}`);
      agreementId = (
        await fx.db
          .insertInto('managementAgreements')
          .values({
            companyId: company.companyId, reference: `MA-M2-${counter++}`, landlordContactId: landlordId, propertyId: property.body.id, unitId: agreement.unit === 'flat1' ? units[0]! : null,
            serviceLevel: 'fully_managed', status: 'active', currencyCode: agreement.currency ?? 'GHS', feeBasis: 'one_off', feeFixedAmount: '100', startDate: agreement.startDate ?? '2026-01-01', expenseApprovalLimit: agreement.limit,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    }
    return { propertyId: property.body.id as string, flat1: units[0]!, flat2: units[1]!, landlordId, agreementId };
  }

  /** A work order reported and triaged (the SLA clock runs), ready to assign. */
  async function triaged(place: { propertyId: string; flat1: string }, unitId: string | null = place.flat1) {
    const reported = await as('owner').post('/api/v1/work-orders', { propertyId: place.propertyId, unitId, categoryCode: 'plumbing', title: 'Leaking pipe', description: 'Water under the sink', source: 'phone', reportedBy: { kind: 'me' } });
    expect(reported.status, JSON.stringify(reported.body)).toBe(201);
    const res = await as('owner').action(`/api/v1/work-orders/${reported.body.id}/triage`, reported.body.version, { priorityCode: 'urgent' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Body;
  }
  const record = async (id: string, who = 'owner') => (await as(who).get(`/api/v1/work-orders/${id}`).expect(200)).body as Body;
  async function assign(id: string, body: Body, who = 'owner', expected = 200) {
    const current = await record(id);
    const res = await as(who).action(`/api/v1/work-orders/${id}/assignments`, current.version, body);
    expect(res.status, JSON.stringify(res.body)).toBe(expected);
    return res.body as Body;
  }
  async function quote(id: string, supplierContactId: string, amount: string, extra: Body = {}) {
    const res = await as('owner').post(`/api/v1/work-orders/${id}/quotes`, { supplierContactId, amount: ghs(amount), ...extra });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as Body[]).at(-1)!;
  }
  const auditActions = async (entityId: string) =>
    (await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', entityId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.action);
  const outbox = async (aggregateId: string) =>
    (await fx.db.selectFrom('outboxEvents').select('eventType').where('aggregateId', '=', aggregateId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.eventType);

  let a: Awaited<ReturnType<typeof block>>;
  let b: Awaited<ReturnType<typeof block>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    officeB = (await fx.office(company.companyId, `M2B${counter++}`)).id;
    // A coordinator who assigns and takes quotes but does not approve (a company role).
    const coordinatorRole = await fx.db
      .insertInto('roles')
      .values({ companyId: company.companyId, key: `coordinator_${counter++}`, name: 'Maintenance coordinator', audience: 'staff' })
      .returning(['id', 'key'])
      .executeTakeFirstOrThrow();
    for (const key of ['maintenance.view', 'maintenance.create', 'maintenance.assign', 'property.view', 'contact.view', 'document.view', 'document.upload']) {
      await fx.db.insertInto('rolePermissions').values({ companyId: company.companyId, roleId: coordinatorRole.id, permissionKey: key, scope: 'office' }).execute();
    }
    const now = Math.floor(Date.now() / 1000);
    const people = {
      pm: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] }),
      pmB: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [officeB] }),
      agent: await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] }),
      accountant: await fx.member(company.companyId, { roleKey: 'accountant' }),
      tech1: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
      tech2: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
      techB: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [officeB] }),
      suspended: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId], status: 'suspended' }),
    };
    const coordinatorUser = await fx.db.insertInto('users').values({ email: `coordinator-${fx.uniqueSuffix()}@company.test`, displayName: 'Coordinator', status: 'active' }).returning('id').executeTakeFirstOrThrow();
    const coordinator = await fx.db
      .insertInto('companyMemberships')
      .values({ companyId: company.companyId, userId: coordinatorUser.id, roleId: coordinatorRole.id, membershipType: 'staff', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.insertInto('membershipOffices').values({ companyId: company.companyId, membershipId: coordinator.id, officeId: company.officeId }).execute();
    for (const [name, member] of Object.entries(people)) members[name] = member.membershipId;
    members['coordinator'] = coordinator.id;
    members['owner'] = company.ownerMembershipId;
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['coordinator', coordinatorUser.id, company.companyId],
      ...Object.entries(people).map(([name, member]) => [name, member.userId, company.companyId] as const),
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m2-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m2-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    a = await block(company.officeId, { limit: '1000' });
    b = await block(officeB);
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  describe('assignment (MR-5)', () => {
    it('assigns a technician: Reported becomes Assigned, the first response is stamped, audited and announced', async () => {
      const wo = await triaged(a);
      expect(wo.canAssign).toBe(true);
      expect(wo.activeAssignment).toBeNull();
      const start = new Date(Date.now() + 86_400_000).toISOString();
      const end = new Date(Date.now() + 90_000_000).toISOString();
      const assigned = await assign(wo.id, { membershipId: members['tech1'], scheduledStart: start, scheduledEnd: end });
      expect(assigned.status).toBe('assigned');
      expect(assigned.firstRespondedAt).not.toBeNull();
      expect(assigned.activeAssignment).toMatchObject({ kind: 'member', assignee: { id: members['tech1'] }, status: 'active', scheduledStart: start, insuranceOverride: null });
      expect(assigned.activeAssignment.assignedBy.id).toBe(members['owner']);
      expect(await auditActions(wo.id)).toContain('maintenance.assigned');
      expect(await outbox(wo.id)).toContain('maintenance.assigned');
      const history = (await as('owner').get(`/api/v1/work-orders/${wo.id}/history`).expect(200)).body as Body[];
      expect(history.at(-1)).toMatchObject({ fromStatus: 'reported', toStatus: 'assigned' });
    });

    it('reassigning ends the earlier assignment (one active), keeps the first response time, and refuses the same assignee', async () => {
      const wo = await triaged(a);
      const first = await assign(wo.id, { membershipId: members['tech1'] });
      await assign(wo.id, { membershipId: members['tech1'] }, 'owner', 422);
      const second = await assign(wo.id, { membershipId: members['tech2'] });
      expect(second.firstRespondedAt).toBe(first.firstRespondedAt);
      expect(second.activeAssignment.assignee.id).toBe(members['tech2']);
      const trail = (await as('owner').get(`/api/v1/work-orders/${wo.id}/assignments`).expect(200)).body as Body[];
      expect(trail.map((row) => [row.assignee.id, row.status])).toEqual([
        [members['tech1'], 'reassigned'],
        [members['tech2'], 'active'],
      ]);
      expect(trail[0]!.endedAt).not.toBeNull();
      expect(await auditActions(wo.id)).toContain('maintenance.reassigned');
    });

    it('refuses an untriaged work order, a stale version, both or neither assignee, and members who cannot do the work', async () => {
      const reported = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, unitId: a.flat1, categoryCode: 'plumbing', title: 'Drip', description: 'Tap drips', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      expect(reported.body.canAssign).toBe(false);
      expect((await as('owner').action(`/api/v1/work-orders/${reported.body.id}/assignments`, reported.body.version, { membershipId: members['tech1'] })).status).toBe(422);
      const wo = await triaged(a);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version - 1, { membershipId: members['tech1'] })).status).toBe(412);
      for (const body of [{}, { membershipId: members['tech1'], supplierContactId: await insured() }]) {
        const res = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, body);
        expect(res.status).toBe(422);
        expect(res.body.errors[0].code).toBe('one-of');
      }
      // An agent (no maintenance.update), a suspended technician, and a technician of another office.
      for (const who of ['agent', 'suspended', 'techB']) {
        const res = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: members[who] });
        expect(res.status, who).toBe(422);
        expect(res.body.errors[0]).toMatchObject({ field: 'membershipId', code: 'not-assignable' });
      }
      const bad = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: members['tech1'], scheduledStart: new Date(Date.now() + 7_200_000).toISOString(), scheduledEnd: new Date(Date.now() + 3_600_000).toISOString() });
      expect(bad.status).toBe(422);
      expect(bad.body.errors[0]).toMatchObject({ field: 'scheduledEnd', code: 'range' });
    });

    it('a cancelled work order is not assigned; only those who assign may assign', async () => {
      const wo = await triaged(a);
      for (const who of ['tech1', 'agent', 'accountant']) {
        const res = await as(who).action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: members['tech1'] });
        expect([403, 404], who).toContain(res.status);
      }
      const cancelled = await as('owner').action(`/api/v1/work-orders/${wo.id}/cancel`, wo.version, { reason: 'Tenant fixed it' }).expect(200);
      expect(cancelled.body.canAssign).toBe(false);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, cancelled.body.version, { membershipId: members['tech1'] })).status).toBe(422);
    });
  });

  describe('assigned scope with two technicians', () => {
    it('the assignee sees and schedules their job; the other technician does not see it; a reassignment moves it', async () => {
      const wo = await triaged(a);
      await assign(wo.id, { membershipId: members['tech1'] });
      expect((await as('tech1').get(`/api/v1/work-orders/${wo.id}`)).status).toBe(200);
      expect((await as('tech2').get(`/api/v1/work-orders/${wo.id}`)).status).toBe(404);
      expect((await as('tech2').get(`/api/v1/work-orders/${wo.id}/assignments`)).status).toBe(404);
      const start = new Date(Date.now() + 172_800_000).toISOString();
      const end = new Date(Date.now() + 176_400_000).toISOString();
      const scheduled = await as('tech1').post(`/api/v1/work-orders/${wo.id}/schedule`, { scheduledStart: start, scheduledEnd: end });
      expect(scheduled.status, JSON.stringify(scheduled.body)).toBe(200);
      expect(scheduled.body.at(-1)).toMatchObject({ scheduledStart: start, scheduledEnd: end });
      expect(await outbox(wo.id)).toContain('maintenance.visit_scheduled');
      // A technician does not assign or take quotes, even on their own job.
      expect((await as('tech1').action(`/api/v1/work-orders/${wo.id}/assignments`, (await record(wo.id)).version, { membershipId: members['tech2'] })).status).toBe(403);
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: await insured(), amount: ghs('100') })).status).toBe(403);
      await assign(wo.id, { membershipId: members['tech2'] });
      expect((await as('tech1').get(`/api/v1/work-orders/${wo.id}`)).status).toBe(404);
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/schedule`, { scheduledStart: start, scheduledEnd: end })).status).toBe(404);
      expect((await as('tech2').get(`/api/v1/work-orders/${wo.id}`)).status).toBe(200);
    });

    it('scheduling needs an active assignment and a real window', async () => {
      const wo = await triaged(a);
      const start = new Date(Date.now() + 86_400_000).toISOString();
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/schedule`, { scheduledStart: start, scheduledEnd: start })).status).toBe(422);
      await assign(wo.id, { membershipId: members['tech1'] });
      const same = await as('owner').post(`/api/v1/work-orders/${wo.id}/schedule`, { scheduledStart: start, scheduledEnd: start });
      expect(same.status).toBe(422);
      expect(same.body.errors[0].code).toBe('range');
    });

    it('a property manager of another office neither sees nor assigns', async () => {
      const wo = await triaged(a);
      expect((await as('pmB').get(`/api/v1/work-orders/${wo.id}`)).status).toBe(404);
      expect((await as('pmB').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: members['tech1'] })).status).toBe(404);
      // In their own office they assign their own technician.
      const woB = await triaged(b);
      expect((await as('pmB').action(`/api/v1/work-orders/${woB.id}/assignments`, woB.version, { membershipId: members['techB'] })).status).toBe(200);
    });
  });

  describe('suppliers and insurance (SU-1, P8-D7)', () => {
    it('assigns an insured supplier; refuses one without valid insurance unless overridden with a reason by someone who approves', async () => {
      const good = await insured(`Insured Plumbing ${counter}`);
      const wo = await triaged(a);
      const assigned = await assign(wo.id, { supplierContactId: good });
      expect(assigned.activeAssignment).toMatchObject({ kind: 'supplier', assignee: { id: good }, insuranceOverride: null });
      // An override is refused for an insured supplier.
      const wo2 = await triaged(a);
      const notNeeded = await as('owner').action(`/api/v1/work-orders/${wo2.id}/assignments`, wo2.version, { supplierContactId: good, insuranceOverrideReason: 'Urgent' });
      expect(notNeeded.status).toBe(422);
      expect(notNeeded.body.errors[0].code).toBe('not-needed');

      for (const lapsed of [await supplier(), await insured(undefined, isoDate(-1))]) {
        const wo3 = await triaged(a);
        const refused = await as('owner').action(`/api/v1/work-orders/${wo3.id}/assignments`, wo3.version, { supplierContactId: lapsed });
        expect(refused.status).toBe(422);
        expect(refused.body.errors[0]).toMatchObject({ field: 'supplierContactId', code: 'insurance' });
        // The coordinator assigns but does not approve: no override.
        expect((await as('coordinator').action(`/api/v1/work-orders/${wo3.id}/assignments`, wo3.version, { supplierContactId: lapsed, insuranceOverrideReason: 'Only plumber available tonight' })).status).toBe(403);
        const overridden = await as('pm').action(`/api/v1/work-orders/${wo3.id}/assignments`, wo3.version, { supplierContactId: lapsed, insuranceOverrideReason: 'Only plumber available tonight' });
        expect(overridden.status, JSON.stringify(overridden.body)).toBe(200);
        expect(overridden.body.activeAssignment.insuranceOverride).toMatchObject({ reason: 'Only plumber available tonight', by: { id: members['pm'] } });
        const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', wo3.id).where('action', '=', 'maintenance.assigned').executeTakeFirstOrThrow();
        expect((audit.metadata as Body)['insuranceOverride']).toBe(true);
      }
    });

    it('insurance on file counts only when clean, current and linked to the supplier; a contact who is not a supplier is refused', async () => {
      const pending = await supplier();
      await document('contact', pending, 'insurance', { expiresOn: isoDate(365), scan: 'pending' });
      const archived = await supplier();
      const archivedDoc = await document('contact', archived, 'insurance', { expiresOn: isoDate(365) });
      await fx.db.updateTable('documents').set({ archivedAt: new Date(), archiveReason: 'Superseded' }).where('id', '=', archivedDoc).execute();
      const wrongType = await supplier();
      await document('contact', wrongType, 'quote', { expiresOn: isoDate(365) });
      for (const id of [pending, archived, wrongType]) {
        const wo = await triaged(a);
        const res = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { supplierContactId: id });
        expect(res.body.errors?.[0]?.code).toBe('insurance');
      }
      const plain = await contact('Not a supplier');
      const wo = await triaged(a);
      const res = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { supplierContactId: plain });
      expect(res.status).toBe(422);
      expect(res.body.errors[0].code).toBe('not-supplier');
    });

    it('lists suppliers with their insurance status, open jobs and last assignment; filters by insurance', async () => {
      const tag = `Listed ${randomUUID().slice(0, 6)}`;
      const valid = await insured(`${tag} Valid`);
      const expiring = await insured(`${tag} Expiring`, isoDate(10));
      const expired = await insured(`${tag} Expired`, isoDate(-3));
      const missing = await supplier(`${tag} Missing`);
      const wo = await triaged(a);
      await assign(wo.id, { supplierContactId: valid });
      const page = (await as('owner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}`).expect(200)).body;
      expect(page.data.map((row: Body) => [row.name.replace(`${tag} `, ''), row.insurance.status, row.openJobs])).toEqual([
        ['Expired', 'expired', 0],
        ['Expiring', 'expiring', 0],
        ['Missing', 'missing', 0],
        ['Valid', 'valid', 1],
      ]);
      expect(page.data.find((row: Body) => row.id === valid).lastAssignedAt).not.toBeNull();
      expect(page.data.find((row: Body) => row.id === expiring).insurance.expiresOn).toBe(isoDate(10));
      const filtered = (await as('owner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}&filter[insurance]=expired,missing`).expect(200)).body;
      expect(filtered.data.map((row: Body) => row.id).sort()).toEqual([expired, missing].sort());
      for (const [status, id] of [['valid', valid], ['expiring', expiring]] as const) {
        const one = (await as('owner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}&filter[insurance]=${status}`).expect(200)).body;
        expect(one.data.map((row: Body) => row.id), status).toEqual([id]);
      }
      expect((await as('owner').get('/api/v1/suppliers?filter[insurance]=lapsed')).status).toBe(422);
      // Paging
      const first = (await as('owner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}&limit=2`).expect(200)).body;
      const second = (await as('owner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}&limit=2&cursor=${first.page.nextCursor}`).expect(200)).body;
      expect([...first.data, ...second.data].map((row: Body) => row.id)).toEqual(page.data.map((row: Body) => row.id));
      // Technicians do not manage suppliers; the other company sees none of ours.
      expect((await as('tech1').get('/api/v1/suppliers')).status).toBe(403);
      expect((await as('otherOwner').get(`/api/v1/suppliers?q=${encodeURIComponent(tag)}`).expect(200)).body.data).toEqual([]);
    });

    it('records when insurance ends, from a clean insurance document of the supplier', async () => {
      const id = await supplier();
      const doc = await document('contact', id, 'insurance');
      const res = await as('owner').post(`/api/v1/suppliers/${id}/insurance`, { documentId: doc, expiresOn: isoDate(200) });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({ expiresOn: isoDate(200), status: 'valid' });
      expect(await auditActions(id)).toContain('supplier.insurance_recorded');
      const other = await supplier();
      expect((await as('owner').post(`/api/v1/suppliers/${other}/insurance`, { documentId: doc, expiresOn: isoDate(200) })).status).toBe(422);
      const notInsurance = await document('contact', id, 'quote');
      expect((await as('owner').post(`/api/v1/suppliers/${id}/insurance`, { documentId: notInsurance, expiresOn: isoDate(200) })).body.errors[0].code).toBe('not-insurance');
      expect((await as('owner').post(`/api/v1/suppliers/${id}/insurance`, { documentId: doc, expiresOn: '2027-02-30' })).status).toBe(422);
      expect((await as('tech1').post(`/api/v1/suppliers/${id}/insurance`, { documentId: doc, expiresOn: isoDate(200) })).status).toBe(403);
      expect((await as('owner').post(`/api/v1/suppliers/${await contact('Plain')}/insurance`, { documentId: doc, expiresOn: isoDate(200) })).status).toBe(404);
    });
  });

  describe('quotes (MR-6)', () => {
    it('takes quotes, accepts one (its total becomes the cost), rejects others with a reason; one accepted at a time', async () => {
      const wo = await triaged(a);
      const s1 = await insured();
      const s2 = await insured();
      const quoteDoc = await document('maintenance_request', wo.id, 'quote');
      const q1 = await quote(wo.id, s1, '700.00', { taxAmount: '105.00', validUntil: isoDate(30), documentId: quoteDoc, notes: 'Replace trap' });
      expect(q1).toMatchObject({ status: 'submitted', total: { amount: '805.00', currency: 'GHS' }, document: { id: quoteDoc } });
      const q2 = await quote(wo.id, s2, '650.00');
      const accepted = await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q1.id}/accept`).expect(200);
      expect(accepted.body.find((q: Body) => q.id === q1.id).status).toBe('accepted');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q2.id}/accept`)).status).toBe(422);
      const rejected = await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q2.id}/reject`, { reason: 'Too slow' }).expect(200);
      expect(rejected.body.find((q: Body) => q.id === q2.id)).toMatchObject({ status: 'rejected', notes: 'Rejected: Too slow' });
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q2.id}/accept`)).status).toBe(422);
      const after = await record(wo.id);
      expect(after.estimate).toEqual({ amount: '805.00', currency: 'GHS' });
      expect(after.approval).toMatchObject({ basis: 'quote', amount: { amount: '805.00' }, required: false, reason: 'within-limit' });
      expect(await auditActions(wo.id)).toEqual(expect.arrayContaining(['maintenance.quote_added', 'maintenance.quote_accepted', 'maintenance.quote_rejected']));
    });

    it('refuses quotes from non-suppliers, bad money, documents of other records, expired quotes, and quotes once work has started', async () => {
      const wo = await triaged(a);
      const s1 = await insured();
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: await contact('Plain'), amount: ghs('10') })).body.errors[0].code).toBe('not-supplier');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: s1, amount: { amount: '10.001', currency: 'GHS' } })).status).toBe(422);
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: s1, amount: { amount: '10', currency: 'XXX' } })).status).toBe(422);
      const other = await triaged(a);
      const foreignDoc = await document('maintenance_request', other.id, 'quote');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: s1, amount: ghs('10'), documentId: foreignDoc })).status).toBe(422);
      const stale = await quote(wo.id, s1, '50.00', { validUntil: isoDate(-1) });
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${stale.id}/accept`)).status).toBe(422);
      // Work started (M3 moves it; here directly): no more quotes or acceptances.
      await assign(wo.id, { membershipId: members['tech1'] });
      const fresh = await quote(wo.id, s1, '60.00');
      await fx.db.updateTable('maintenanceRequests').set({ status: 'in_progress' }).where('id', '=', wo.id).execute();
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: s1, amount: ghs('10') })).status).toBe(422);
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${fresh.id}/accept`)).status).toBe(422);
      expect((await as('owner').post(`/api/v1/work-orders/${randomUUID()}/quotes/${fresh.id}/accept`)).status).toBe(404);
    });
  });

  describe('landlord approval (MR-6, MR-7, P8-D9)', () => {
    async function assignedWithQuote(place: Awaited<ReturnType<typeof block>>, amount: string, unitId: string | null = place.flat1) {
      const wo = await triaged(place, unitId);
      await assign(wo.id, { membershipId: members[place === b ? 'techB' : 'tech1'] });
      const q = await quote(wo.id, await insured(), amount);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q.id}/accept`).expect(200);
      return { wo: await record(wo.id), quoteId: q.id as string };
    }

    it('the rule: above the limit needs approval; at the limit does not; no agreement never; no limit always; another currency always', async () => {
      expect((await assignedWithQuote(a, '1000.01')).wo.approval).toMatchObject({ required: true, reason: 'above-limit', limit: { amount: '1000.00' }, landlord: { id: a.landlordId }, agreement: { id: a.agreementId } });
      expect((await assignedWithQuote(a, '1000.00')).wo.approval).toMatchObject({ required: false, reason: 'within-limit' });
      expect((await assignedWithQuote(b, '99999.00')).wo.approval).toMatchObject({ required: false, reason: 'no-agreement', landlord: null });
      const noLimit = await block(company.officeId, { limit: null });
      expect((await assignedWithQuote(noLimit, '1.00')).wo.approval).toMatchObject({ required: true, reason: 'no-limit' });
      const usd = await block(company.officeId, { limit: '5000', currency: 'USD' });
      expect((await assignedWithQuote(usd, '10.00')).wo.approval).toMatchObject({ required: true, reason: 'other-currency' });
      // A unit's own agreement wins over none; a whole-property request uses only a whole-property agreement.
      const unitOnly = await block(company.officeId, { limit: '100', unit: 'flat1' });
      expect((await assignedWithQuote(unitOnly, '150.00')).wo.approval.reason).toBe('above-limit');
      expect((await assignedWithQuote(unitOnly, '150.00', null)).wo.approval.reason).toBe('no-agreement');
      expect((await assignedWithQuote(unitOnly, '150.00', unitOnly.flat2)).wo.approval.reason).toBe('no-agreement');
      // Before any cost.
      const bare = await triaged(a);
      expect((await record(bare.id)).approval).toMatchObject({ required: false, reason: 'no-cost-yet', basis: null, amount: null });
    });

    it('asks the landlord (Awaiting approval, pending), then records a written approval with its evidence', async () => {
      const { wo } = await assignedWithQuote(a, '1500.00');
      const asked = await as('coordinator').action(`/api/v1/work-orders/${wo.id}/approval-requests`, wo.version);
      expect(asked.status, JSON.stringify(asked.body)).toBe(200);
      expect(asked.body).toMatchObject({ status: 'awaiting_approval', approvalStatus: 'pending', canAssign: true, canRecordDecision: false });
      expect(asked.body.approval).toMatchObject({ asked: { amount: '1500.00', currency: 'GHS' }, cleared: false });
      expect(await outbox(wo.id)).toContain('maintenance.approval_requested');
      expect((await as('coordinator').action(`/api/v1/work-orders/${wo.id}/approval-requests`, asked.body.version)).status).toBe(422);
      // A new quote cannot be accepted while the landlord decides.
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: await insured(), amount: ghs('10') })).status).toBe(422);
      const evidence = await document('maintenance_request', wo.id, 'approval_evidence');
      // The coordinator does not approve.
      expect((await as('coordinator').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'approved', documentId: evidence })).status).toBe(403);
      const pmView = await record(wo.id, 'pm');
      expect(pmView.canRecordDecision).toBe(true);
      const decided = await as('pm').action(`/api/v1/work-orders/${wo.id}/approval`, pmView.version, { decision: 'approved', documentId: evidence });
      expect(decided.status, JSON.stringify(decided.body)).toBe(200);
      expect(decided.body).toMatchObject({ status: 'assigned', approvalStatus: 'approved', canRecordDecision: false });
      expect(decided.body.approval).toMatchObject({ status: 'approved', landlord: { id: a.landlordId }, recordedBy: { id: members['pm'] }, evidence: { id: evidence }, decisionReason: null, asked: { amount: '1500.00' }, cleared: true });
      expect(decided.body.approval.decidedAt).not.toBeNull();
      expect(await auditActions(wo.id)).toContain('maintenance.approved');
      expect(await outbox(wo.id)).toContain('maintenance.approval_recorded');
      const history = (await as('owner').get(`/api/v1/work-orders/${wo.id}/history`).expect(200)).body as Body[];
      expect(history.slice(-2).map((h) => h.toStatus)).toEqual(['awaiting_approval', 'assigned']);
      // Not again.
      expect((await as('pm').action(`/api/v1/work-orders/${wo.id}/approval`, decided.body.version, { decision: 'rejected', reason: 'Changed mind', documentId: evidence })).status).toBe(422);
    });

    it('a written rejection needs a reason and rejects the accepted quote; a cheaper quote within the limit then clears the work', async () => {
      const { wo, quoteId } = await assignedWithQuote(a, '2000.00');
      const asked = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, wo.version).expect(200);
      const evidence = await document('maintenance_request', wo.id, 'approval_evidence');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'rejected', documentId: evidence })).status).toBe(422);
      const otherDoc = await document('maintenance_request', (await triaged(a)).id, 'approval_evidence');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'rejected', reason: 'Too costly', documentId: otherDoc })).status).toBe(422);
      const rejected = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'rejected', reason: 'Too costly', documentId: evidence });
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
      expect(rejected.body).toMatchObject({ status: 'assigned', approvalStatus: 'rejected', approval: { decisionReason: 'Too costly' } });
      const quotes = (await as('owner').get(`/api/v1/work-orders/${wo.id}/quotes`).expect(200)).body as Body[];
      expect(quotes.find((q) => q.id === quoteId)!.status).toBe('rejected');
      expect(rejected.body.approval.cleared).toBe(false);
      // A cheaper quote within the limit: no approval needed; the rejection stays on record (P8-0: a decision is not rewritten).
      const cheaper = await quote(wo.id, await insured(), '900.00');
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${cheaper.id}/accept`).expect(200);
      const round = await record(wo.id);
      expect(round.approval).toMatchObject({ status: 'rejected', required: false, reason: 'within-limit', decisionReason: 'Too costly', asked: { amount: '2000.00' }, cleared: true });
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, round.version)).status).toBe(422);
      // Another dear quote instead: a new round, the earlier decision's details cleared.
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${cheaper.id}/reject`, { reason: 'Unavailable' }).expect(200);
      const dear = await quote(wo.id, await insured(), '1800.00');
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${dear.id}/accept`).expect(200);
      expect((await record(wo.id)).approval).toMatchObject({ status: 'rejected', required: true, cleared: false });
      const again = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, (await record(wo.id)).version);
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.body.approval).toMatchObject({ status: 'pending', asked: { amount: '1800.00' }, decisionReason: null, evidence: null, decidedAt: null });
    });

    it('an approval covers its amount and no more; an estimate is asked about when there is no quote', async () => {
      const { wo, quoteId } = await assignedWithQuote(a, '3000.00');
      const asked = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, wo.version).expect(200);
      const evidence = await document('maintenance_request', wo.id, 'approval_evidence');
      await as('owner').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'approved', documentId: evidence }).expect(200);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${quoteId}/reject`, { reason: 'Supplier withdrew' }).expect(200);
      const withdrawn = await record(wo.id);
      expect(withdrawn).toMatchObject({ approvalStatus: 'approved', estimate: null, approval: { reason: 'no-cost-yet', asked: { amount: '3000.00' }, evidence: { id: evidence } } });
      // An estimate within what the landlord approved needs no new round.
      const within = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, withdrawn.version, { estimate: ghs('2500.00') });
      expect(within.status).toBe(422);
      expect(within.body.detail).toContain('approved this cost already');
      // A dearer quote than approved: not cleared; a new round asks about it.
      const dearer = await quote(wo.id, await insured(), '3200.00');
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${dearer.id}/accept`).expect(200);
      const over = await record(wo.id);
      expect(over.approval).toMatchObject({ status: 'approved', required: true, cleared: false, amount: { amount: '3200.00' } });
      const asked2 = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, over.version);
      expect(asked2.status, JSON.stringify(asked2.body)).toBe(200);
      expect(asked2.body.approval).toMatchObject({ basis: 'quote', asked: { amount: '3200.00' }, status: 'pending', evidence: null });
      // An estimate without a quote, on another work order.
      const bare = await triaged(a);
      await assign(bare.id, { membershipId: members['tech1'] });
      const estimated = await as('owner').action(`/api/v1/work-orders/${bare.id}/approval-requests`, (await record(bare.id)).version, { estimate: ghs('2500.00') });
      expect(estimated.status, JSON.stringify(estimated.body)).toBe(200);
      expect(estimated.body.approval).toMatchObject({ basis: 'estimate', amount: { amount: '2500.00' }, asked: { amount: '2500.00' }, status: 'pending' });
    });

    it('refuses to ask when approval is not needed, before assignment, with a quote and an estimate, or with a stale version', async () => {
      const within = await assignedWithQuote(a, '10.00');
      expect((await as('owner').action(`/api/v1/work-orders/${within.wo.id}/approval-requests`, within.wo.version)).status).toBe(422);
      const none = await assignedWithQuote(b, '5000.00');
      const noAgreement = await as('owner').action(`/api/v1/work-orders/${none.wo.id}/approval-requests`, none.wo.version);
      expect(noAgreement.status).toBe(422);
      expect(noAgreement.body.detail).toContain('No management agreement');
      const above = await assignedWithQuote(a, '5000.00');
      expect((await as('owner').action(`/api/v1/work-orders/${above.wo.id}/approval-requests`, above.wo.version, { estimate: ghs('10.00') })).body.errors[0].code).toBe('quote-accepted');
      expect((await as('owner').action(`/api/v1/work-orders/${above.wo.id}/approval-requests`, above.wo.version - 1)).status).toBe(412);
      const unassigned = await triaged(a);
      expect((await as('owner').action(`/api/v1/work-orders/${unassigned.id}/approval-requests`, unassigned.version, { estimate: ghs('5000.00') })).status).toBe(422);
    });
  });

  describe('documents of work orders and suppliers', () => {
    it('upload tickets for a work order and a supplier; a supplier takes insurance documents only', async () => {
      const wo = await triaged(a);
      const file = Buffer.from('%PDF-1.4 quote');
      const sha256 = createHash('sha256').update(file).digest('hex');
      const ticket = await as('coordinator').post('/api/v1/documents/uploads', { entityType: 'maintenance_request', entityId: wo.id, title: 'Quote', documentTypeCode: 'quote', fileName: 'quote.pdf', contentType: 'application/pdf', size: file.length, sha256 });
      expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
      const s = await supplier();
      const insurance = await as('owner').post('/api/v1/documents/uploads', { entityType: 'contact', entityId: s, title: 'Liability cover', documentTypeCode: 'insurance', fileName: 'cover.pdf', contentType: 'application/pdf', size: file.length, sha256 });
      expect(insurance.status, JSON.stringify(insurance.body)).toBe(201);
      expect((await as('owner').post('/api/v1/documents/uploads', { entityType: 'contact', entityId: s, title: 'ID', documentTypeCode: 'quote', fileName: 'id.pdf', contentType: 'application/pdf', size: file.length, sha256 })).status).toBe(422);
      // Not a supplier: no documents through this route.
      expect((await as('owner').post('/api/v1/documents/uploads', { entityType: 'contact', entityId: await contact('Plain'), title: 'Cover', documentTypeCode: 'insurance', fileName: 'c.pdf', contentType: 'application/pdf', size: file.length, sha256 })).status).toBe(404);
      // A technician uploads to their own job only.
      expect((await as('tech1').post('/api/v1/documents/uploads', { entityType: 'maintenance_request', entityId: wo.id, title: 'Photo', documentTypeCode: 'quote', fileName: 'p.pdf', contentType: 'application/pdf', size: file.length, sha256 })).status).toBe(404);
    });

    it('lists the documents of a work order and of a supplier within scope', async () => {
      const wo = await triaged(a);
      const doc = await document('maintenance_request', wo.id, 'quote');
      const list = (await as('owner').get(`/api/v1/work-orders/${wo.id}/documents`).expect(200)).body;
      expect((list.data ?? list).map((d: Body) => d.id)).toContain(doc);
      expect((await as('tech1').get(`/api/v1/work-orders/${wo.id}/documents`)).status).toBe(404);
      await assign(wo.id, { membershipId: members['tech1'] });
      expect((await as('tech1').get(`/api/v1/work-orders/${wo.id}/documents`)).status).toBe(200);
      const s = await insured();
      const supplierDocs = (await as('owner').get(`/api/v1/suppliers/${s}/documents`).expect(200)).body;
      expect((supplierDocs.data ?? supplierDocs)).toHaveLength(1);
      expect((await as('tech1').get(`/api/v1/suppliers/${s}/documents`)).status).toBe(404);
      expect((await as('otherOwner').get(`/api/v1/suppliers/${s}/documents`)).status).toBe(404);
    });
  });

  describe('isolation and erasure', () => {
    it('another company reaches none of it', async () => {
      const wo = await triaged(a);
      const s = await insured();
      const q = await quote(wo.id, s, '10.00');
      for (const path of [`/api/v1/work-orders/${wo.id}/assignments`, `/api/v1/work-orders/${wo.id}/quotes`, `/api/v1/work-orders/${wo.id}/documents`]) {
        expect((await as('otherOwner').get(path)).status, path).toBe(404);
      }
      expect((await as('otherOwner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { supplierContactId: s })).status).toBe(404);
      expect((await as('otherOwner').post(`/api/v1/work-orders/${wo.id}/quotes/${q.id}/accept`)).status).toBe(404);
      expect((await as('otherOwner').post(`/api/v1/suppliers/${s}/insurance`, { documentId: randomUUID(), expiresOn: isoDate(10) })).status).toBe(404);
      // Nor can another company's supplier or member be assigned here.
      const theirs = (await fx.db.insertInto('contacts').values({ companyId: other.companyId, contactType: 'person', displayName: 'Their plumber' }).returning('id').executeTakeFirstOrThrow()).id;
      await fx.db.insertInto('contactRelationships').values({ companyId: other.companyId, contactId: theirs, relationshipType: 'supplier', status: 'active' }).execute();
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { supplierContactId: theirs })).body.errors[0].code).toBe('not-supplier');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: other.ownerMembershipId })).body.errors[0].code).toBe('not-assignable');
    });

    it("a landlord's decision is kept while their tenancy records are retained; an erased supplier is no longer assignable", async () => {
      const place = await block(company.officeId, { limit: '10' });
      const wo = await triaged(place);
      await assign(wo.id, { membershipId: members['tech1'] });
      const q = await quote(wo.id, await insured(), '500.00');
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${q.id}/accept`).expect(200);
      const asked = await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, (await record(wo.id)).version).expect(200);
      const evidence = await document('maintenance_request', wo.id, 'approval_evidence');
      await as('owner').action(`/api/v1/work-orders/${wo.id}/approval`, asked.body.version, { decision: 'rejected', reason: 'I will use my own builder', documentId: evidence }).expect(200);
      // A landlord of an agreement is kept with the tenancy records until the jurisdiction's retention period (ADR-009; none is set
      // before the legal review, suite 17), so erasure is refused and the decision stays whole. The blanking of the reason once
      // erasure is allowed is checked in the database (suite 27, ADR-009 §7).
      await expect(fx.eraseContact(company.companyId, place.landlordId!)).rejects.toThrow(/cannot be erased: .*tenancy_record|cannot be erased: management_agreement/);
      expect((await record(wo.id)).approval).toMatchObject({ status: 'rejected', decisionReason: 'I will use my own builder', evidence: { id: evidence } });
      const erasedSupplier = await insured();
      await fx.eraseContact(company.companyId, erasedSupplier);
      const wo2 = await triaged(a);
      expect((await as('owner').action(`/api/v1/work-orders/${wo2.id}/assignments`, wo2.version, { supplierContactId: erasedSupplier })).body.errors[0].code).toBe('not-supplier');
    });
  });
});
