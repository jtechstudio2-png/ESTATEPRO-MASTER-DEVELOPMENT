import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8500000 + counter++).padStart(7, '0')}`;
const isoDate = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const ghs = (amount: string) => ({ amount, currency: 'GHS' });

/**
 * Phase 8 milestone M3: start (someone assigned, approval cleared), hold and
 * resume, work logs with labour and materials, photos with a stage (W8-S1),
 * completion with what was done, the "after" photo and the supplier's
 * invoice (P8-D16), "not fixed" (P8-D4), close with the actual cost and who
 * pays, the tenant's repair recharge on the lease (P8-D3, W8-S3) and the
 * unit made available (P8-D14); assignments end with the work order; scopes,
 * other companies, audit and outbox.
 */
describe('M3: work, evidence, completion, close and recharge', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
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
      del: (path: string) => auth(t.http.delete(path)),
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  async function contact(name: string) {
    const res = await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  async function insuredSupplier() {
    const id = await contact(`Supplier ${randomUUID().slice(0, 6)}`);
    await fx.db.insertInto('contactRelationships').values({ companyId: company.companyId, contactId: id, relationshipType: 'supplier', status: 'active' }).execute();
    await document('contact', id, 'insurance', { expiresOn: isoDate(365) });
    return id;
  }

  /** A clean document linked to a record, as the upload flow leaves it once scanned. */
  async function document(entityType: 'contact' | 'maintenance_request', entityId: string, typeCode: string, options: { expiresOn?: string; mime?: string } = {}) {
    const doc = await fx.db
      .insertInto('documents')
      .values({ companyId: company.companyId, title: `${typeCode} ${counter++}`, documentTypeCode: typeCode, category: typeCode === 'maintenance_photo' ? 'media' : 'other', expiresOn: options.expiresOn ?? null })
      .returning('id')
      .executeTakeFirstOrThrow();
    const version = await fx.db
      .insertInto('documentVersions')
      .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'file', mimeType: options.mime ?? 'application/pdf', sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: 'clean', scannedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
    await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType, entityId }).execute();
    return doc.id;
  }
  const photo = (workOrderId: string) => document('maintenance_request', workOrderId, 'maintenance_photo', { mime: 'image/jpeg' });

  /** A property with two flats; flat 1 let (GHS) to a tenant. Optionally a management agreement with a limit. */
  async function block(agreementLimit?: string) {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Completion Court ${counter}`, propertyTypeId: typeId, officeId: company.officeId,
        address: { countryCode: 'GH', addressLine1: `${counter++} Done Street`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const units: string[] = [];
    for (const label of ['Flat 1', 'Flat 2']) units.push((await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: label, unitTypeId: flatType }).expect(201)).body.id);
    const tenantId = await contact(`Tenant ${randomUUID().slice(0, 6)}`);
    const lease = await fx.db
      .insertInto('leases')
      .values({ companyId: company.companyId, reference: `LSE-M3-${fx.uniqueSuffix()}`, unitId: units[0]!, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2026-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.insertInto('leaseParties').values({ companyId: company.companyId, leaseId: lease.id, contactId: tenantId, partyRole: 'tenant', isPrimary: true }).execute();
    if (agreementLimit) {
      const landlordId = await contact(`Landlord ${randomUUID().slice(0, 6)}`);
      await fx.db
        .insertInto('managementAgreements')
        .values({ companyId: company.companyId, reference: `MA-M3-${counter++}`, landlordContactId: landlordId, propertyId: property.body.id, serviceLevel: 'fully_managed', status: 'active', currencyCode: 'GHS', feeBasis: 'one_off', feeFixedAmount: '100', startDate: '2026-01-01', expenseApprovalLimit: agreementLimit })
        .execute();
    }
    return { propertyId: property.body.id as string, flat1: units[0]!, flat2: units[1]!, leaseId: lease.id, tenantId };
  }

  const record = async (id: string, who = 'owner') => (await as(who).get(`/api/v1/work-orders/${id}`).expect(200)).body as Body;
  async function act(path: string, id: string, body: Body = {}, who = 'owner', expected = 200) {
    const current = await record(id);
    const res = await as(who).action(`/api/v1/work-orders/${id}/${path}`, current.version, body);
    expect(res.status, JSON.stringify(res.body)).toBe(expected);
    return res.body as Body;
  }
  /** Reported on flat 1 (plumbing unless said), triaged, assigned. */
  async function assigned(place: { propertyId: string; flat1: string }, assignee: Body = {}, categoryCode = 'plumbing') {
    const reported = await as('owner').post('/api/v1/work-orders', { propertyId: place.propertyId, unitId: place.flat1, categoryCode, title: 'Leak', description: 'Water under the sink', source: 'phone', reportedBy: { kind: 'me' } });
    expect(reported.status, JSON.stringify(reported.body)).toBe(201);
    const triaged = await as('owner').action(`/api/v1/work-orders/${reported.body.id}/triage`, reported.body.version, { priorityCode: 'urgent' }).expect(200);
    const res = await as('owner').action(`/api/v1/work-orders/${reported.body.id}/assignments`, triaged.body.version, Object.keys(assignee).length > 0 ? assignee : { membershipId: members['tech1'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Body;
  }
  async function started(place: { propertyId: string; flat1: string }, assignee: Body = {}, categoryCode = 'plumbing') {
    const wo = await assigned(place, assignee, categoryCode);
    return act('start', wo.id);
  }
  async function completed(place: { propertyId: string; flat1: string }) {
    const wo = await started(place);
    return act('complete', wo.id, { note: 'Replaced the washer' });
  }
  const auditActions = async (entityId: string) =>
    (await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', entityId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.action);
  const outbox = async (aggregateId: string) =>
    (await fx.db.selectFrom('outboxEvents').select(['eventType', 'payload']).where('aggregateId', '=', aggregateId).orderBy('occurredAt').orderBy('entryNo').execute());
  const history = async (id: string) => (await as('owner').get(`/api/v1/work-orders/${id}/history`).expect(200)).body as Body[];

  let a: Awaited<ReturnType<typeof block>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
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
      await fx.linkIdentity(userId, `m3-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m3-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    a = await block();
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  describe('start, hold and resume (MR-8, TJ-2)', () => {
    it('the assignee starts, holds with a reason and resumes; the history keeps the reason; audited and announced', async () => {
      const wo = await assigned(a);
      expect(wo.canStart).toBe(true);
      const start = await act('start', wo.id, {}, 'tech1');
      expect(start).toMatchObject({ status: 'in_progress', canHold: true, canComplete: true, canStart: false });
      expect((await as('tech1').action(`/api/v1/work-orders/${wo.id}/hold`, start.version, { reason: 'x' })).status).toBe(422);
      const held = await act('hold', wo.id, { reason: 'Waiting for a fitting' }, 'tech1');
      expect(held).toMatchObject({ status: 'on_hold', onHoldReason: 'Waiting for a fitting', canResume: true, canComplete: false });
      expect((await as('tech1').action(`/api/v1/work-orders/${wo.id}/complete`, held.version, { note: 'Done' })).status).toBe(422);
      const resumed = await act('resume', wo.id, {}, 'tech1');
      expect(resumed).toMatchObject({ status: 'in_progress', onHoldReason: null });
      expect((await history(wo.id)).find((h) => h.toStatus === 'on_hold')!.note).toBe('Waiting for a fitting');
      expect(await auditActions(wo.id)).toEqual(expect.arrayContaining(['maintenance.started', 'maintenance.held', 'maintenance.resumed']));
      expect((await outbox(wo.id)).map((e) => e.eventType)).toEqual(expect.arrayContaining(['maintenance.started', 'maintenance.held', 'maintenance.resumed']));
    });

    it('refuses the wrong status, a stale version, another technician, an agent and the accountant', async () => {
      const wo = await assigned(a);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/start`, wo.version - 1)).status).toBe(412);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/resume`, wo.version)).status).toBe(422);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/hold`, wo.version, { reason: 'Parts' })).status).toBe(422);
      expect((await as('tech2').action(`/api/v1/work-orders/${wo.id}/start`, wo.version)).status).toBe(404);
      for (const who of ['agent', 'accountant']) expect((await as(who).action(`/api/v1/work-orders/${wo.id}/start`, wo.version)).status, who).toBe(403);
      const reported = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, unitId: a.flat1, categoryCode: 'plumbing', title: 'x', description: 'x', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      expect(reported.body.canStart).toBe(false);
      expect((await as('owner').action(`/api/v1/work-orders/${reported.body.id}/start`, reported.body.version)).status).toBe(422);
    });

    it('the landlord\'s approval holds the start until cleared; a rejection of a dearer quote no longer holds a cheaper one', async () => {
      const managed = await block('1000');
      const wo = await assigned(managed);
      const supplier = await insuredSupplier();
      const dear = (await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: supplier, amount: ghs('1500.00') }).expect(201)).body.at(-1);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${dear.id}/accept`).expect(200);
      const needs = await record(wo.id);
      expect(needs.canStart).toBe(false);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/start`, needs.version)).status).toBe(422);
      const asked = await act('approval-requests', wo.id);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/start`, asked.version)).status).toBe(422);
      const evidence = await document('maintenance_request', wo.id, 'approval_evidence');
      await act('approval', wo.id, { decision: 'rejected', reason: 'Too dear', documentId: evidence });
      const cheaper = (await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: supplier, amount: ghs('800.00') }).expect(201)).body.at(-1);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${cheaper.id}/accept`).expect(200);
      expect((await record(wo.id)).canStart).toBe(true);
      const start = await act('start', wo.id);
      expect(start).toMatchObject({ status: 'in_progress', approvalStatus: 'not_required' });
      const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', wo.id).where('action', '=', 'maintenance.started').executeTakeFirstOrThrow();
      expect(audit.metadata).toMatchObject({ approval: 'rejected', approvalRoundClosed: true });
      expect(await auditActions(wo.id)).toContain('maintenance.rejected');
    });
  });

  describe('work logs (TJ-3, MNT-06)', () => {
    it('records labour and materials with the cost computed, names the currency, and lists them', async () => {
      const wo = await started(a);
      const logs = await as('tech1').post(`/api/v1/work-orders/${wo.id}/work-logs`, {
        labourMinutes: 45, labourCost: '50.00', currency: 'GHS', notes: 'Replaced the trap',
        materials: [{ description: 'Trap', quantity: '1', unitCost: '60.00' }, { description: 'Sealant', quantity: '3', unitCost: '0.333' }],
      });
      expect(logs.status, JSON.stringify(logs.body)).toBe(201);
      expect(logs.body[0]).toMatchObject({
        labourMinutes: 45, labourCost: { amount: '50.00', currency: 'GHS' }, cost: { amount: '111.00', currency: 'GHS' }, notes: 'Replaced the trap',
        recordedBy: { id: members['tech1'] },
      });
      expect(logs.body[0].materials.map((m: Body) => m.total.amount)).toEqual(['60.00', '1.00']);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourMinutes: 30, notes: 'Checked it twice' }).expect(201);
      const after = await record(wo.id);
      expect(after.costSummary.workLogged).toEqual({ amount: '111.00', currency: 'GHS' });
      expect((await as('owner').get(`/api/v1/work-orders/${wo.id}/work-logs`).expect(200)).body).toHaveLength(2);
      expect(await auditActions(wo.id)).toContain('maintenance.work_logged');
    });

    it('refuses costs without or in another currency, empty entries, bad times, unstarted work and other technicians', async () => {
      const wo = await started(a);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourCost: '10', currency: 'GHS' }).expect(201);
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourCost: '10' })).body.errors[0].field).toBe('currency');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourCost: '10', currency: 'USD' })).body.errors[0].code).toBe('currency');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourCost: '10.001', currency: 'GHS' })).status).toBe(422);
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, {})).body.errors[0].code).toBe('empty');
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { notes: 'x', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T09:00:00Z' })).body.errors[0].code).toBe('range');
      expect((await as('tech2').post(`/api/v1/work-orders/${wo.id}/work-logs`, { notes: 'x' })).status).toBe(404);
      expect((await as('agent').post(`/api/v1/work-orders/${wo.id}/work-logs`, { notes: 'x' })).status).toBe(403);
      const notStarted = await assigned(a);
      expect((await as('owner').post(`/api/v1/work-orders/${notStarted.id}/work-logs`, { notes: 'x' })).status).toBe(422);
    });
  });

  describe('photos (W8-S1)', () => {
    it('adds images of the work order with a stage and caption, removes them while open, keeps them once completed', async () => {
      const wo = await started(a);
      const before = await photo(wo.id);
      const added = await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: before, stage: 'before', caption: 'Drip under the sink' });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      expect(added.body[0]).toMatchObject({ document: { id: before }, stage: 'before', caption: 'Drip under the sink', addedBy: { id: members['tech1'] } });
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: before, stage: 'after' })).status).toBe(422);
      const pdf = await document('maintenance_request', wo.id, 'other');
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: pdf, stage: 'evidence' })).body.errors[0].code).toBe('not-image');
      const elsewhere = await photo((await assigned(a)).id);
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: elsewhere, stage: 'evidence' })).status).toBe(422);
      expect((await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: before, stage: 'during' })).status).toBe(422);
      expect((await as('tech2').get(`/api/v1/work-orders/${wo.id}/photos`)).status).toBe(404);
      const extra = await photo(wo.id);
      await as('tech1').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: extra, stage: 'evidence' }).expect(201);
      expect((await as('tech1').del(`/api/v1/work-orders/${wo.id}/photos/${extra}`).expect(200)).body).toHaveLength(1);
      expect(await auditActions(wo.id)).toEqual(expect.arrayContaining(['maintenance.photo_added', 'maintenance.photo_removed']));
      await act('complete', wo.id, { note: 'Fixed' }, 'tech1');
      expect((await as('tech1').del(`/api/v1/work-orders/${wo.id}/photos/${before}`)).status).toBe(422);
      // Late evidence until closed.
      await as('owner').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: extra, stage: 'after' }).expect(201);
    });
  });

  describe('completion (MR-9, P8-D16) and "not fixed" (P8-D4)', () => {
    it('needs what was done; the history keeps it', async () => {
      const wo = await started(a);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, wo.version, {})).status).toBe(422);
      const done = await act('complete', wo.id, { note: 'Replaced the washer' }, 'tech1');
      expect(done).toMatchObject({ status: 'completed', completionNote: 'Replaced the washer', canClose: false, canReopen: false });
      expect((await record(wo.id)).canClose).toBe(true);
      expect((await history(wo.id)).at(-1)).toMatchObject({ toStatus: 'completed', note: 'Replaced the washer' });
      expect((await outbox(wo.id)).map((e) => e.eventType)).toContain('maintenance.completed');
    });

    it('a category the company marks needs an "after" photo', async () => {
      await as('owner').put('/api/v1/settings/maintenance', { photoRequiredCategories: ['electrical'] }).expect(200);
      try {
        const wo = await started(a, {}, 'electrical');
        expect(wo.photosRequired).toBe(true);
        const refused = await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, wo.version, { note: 'Rewired' });
        expect(refused.status).toBe(422);
        expect(refused.body.errors[0]).toMatchObject({ field: 'photos', code: 'after-photo' });
        await as('owner').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: await photo(wo.id), stage: 'before' }).expect(201);
        expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, (await record(wo.id)).version, { note: 'Rewired' })).status).toBe(422);
        await as('owner').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: await photo(wo.id), stage: 'after' }).expect(201);
        expect((await act('complete', wo.id, { note: 'Rewired' })).status).toBe('completed');
      } finally {
        await as('owner').put('/api/v1/settings/maintenance', { photoRequiredCategories: [] }).expect(200);
      }
    });

    it("a supplier's job needs their invoice, a document of this work order", async () => {
      const wo = await started(a, { supplierContactId: await insuredSupplier() });
      const missing = await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, wo.version, { note: 'Fixed by supplier' });
      expect(missing.body.errors[0]).toMatchObject({ field: 'invoiceDocumentId', code: 'required' });
      const notInvoice = await document('maintenance_request', wo.id, 'quote');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, wo.version, { note: 'Fixed', invoiceDocumentId: notInvoice })).body.errors[0].code).toBe('not-invoice');
      const foreign = await document('maintenance_request', (await assigned(a)).id, 'invoice');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/complete`, wo.version, { note: 'Fixed', invoiceDocumentId: foreign })).status).toBe(422);
      const invoice = await document('maintenance_request', wo.id, 'invoice');
      const done = await act('complete', wo.id, { note: 'Fixed by supplier', invoiceDocumentId: invoice });
      expect(done.supplierInvoice).toMatchObject({ id: invoice });
    });

    it('"not fixed" reopens with a reason (staff who close), clears the completion, and completes again', async () => {
      const wo = await completed(a);
      expect((await as('tech1').action(`/api/v1/work-orders/${wo.id}/reopen`, wo.version, { reason: 'Still dripping' })).status).toBe(403);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/reopen`, wo.version, { reason: 'x' })).status).toBe(422);
      const reopened = await act('reopen', wo.id, { reason: 'Still dripping' }, 'pm');
      expect(reopened).toMatchObject({ status: 'in_progress', completionNote: null, reopenReason: 'Still dripping', completedAt: null });
      expect((await history(wo.id)).at(-1)).toMatchObject({ fromStatus: 'completed', toStatus: 'in_progress', note: 'Still dripping' });
      expect((await act('complete', wo.id, { note: 'Replaced the cartridge too' }, 'tech1')).completionNote).toBe('Replaced the cartridge too');
      expect(await auditActions(wo.id)).toContain('maintenance.reopened');
    });
  });

  describe('close (MR-10, §7.3 step 7, P8-D3, P8-D14)', () => {
    it('the landlord pays: cost and who pays recorded; the assignment completes; Phase 9 gets the event', async () => {
      const wo = await completed(a);
      const closed = await act('close', wo.id, { actualCost: ghs('240.00'), costResponsibility: 'landlord' }, 'pm');
      expect(closed).toMatchObject({ status: 'closed', costResponsibility: 'landlord', actualCost: { amount: '240.00', currency: 'GHS' }, recharge: null, activeAssignment: null, canClose: false });
      const trail = (await as('owner').get(`/api/v1/work-orders/${wo.id}/assignments`).expect(200)).body as Body[];
      expect(trail.at(-1)).toMatchObject({ status: 'completed' });
      expect(trail.at(-1)!.endedAt).not.toBeNull();
      const event = (await outbox(wo.id)).find((e) => e.eventType === 'maintenance.closed')!;
      expect(event.payload).toMatchObject({ costResponsibility: 'landlord', actualCost: { amount: '240.00', currency: 'GHS' }, rechargeChargeId: null });
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/reopen`, closed.version, { reason: 'Again' })).status).toBe(422);
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { notes: 'late' })).status).toBe(422);
    });

    it('the tenant pays: a repair recharge is posted on the lease, traced to the work order', async () => {
      const wo = await completed(a);
      // A property manager closes but does not manage rent (no rent.manage): refused, nothing closed.
      expect((await as('pm').action(`/api/v1/work-orders/${wo.id}/close`, wo.version, { actualCost: ghs('300.00'), costResponsibility: 'tenant', recharge: { amount: '300.00' } })).status).toBe(403);
      expect((await record(wo.id)).status).toBe('completed');
      const closed = await act('close', wo.id, { actualCost: ghs('300.00'), costResponsibility: 'tenant', recharge: { amount: '300.00' } });
      expect(closed.recharge).toMatchObject({ amount: { amount: '300.00', currency: 'GHS' }, status: 'posted' });
      const charge = await fx.db.selectFrom('rentCharges').select(['leaseId', 'chargeType', 'description', 'maintenanceRequestId', 'status']).where('id', '=', closed.recharge.id).executeTakeFirstOrThrow();
      expect(charge).toMatchObject({ leaseId: a.leaseId, chargeType: 'repair_recharge', maintenanceRequestId: wo.id, status: 'posted' });
      expect(charge.description).toContain(wo.reference);
      expect(await auditActions(closed.recharge.id)).toContain('rent_charge.created');
      expect((await outbox(wo.id)).find((e) => e.eventType === 'maintenance.closed')!.payload).toMatchObject({ rechargeChargeId: closed.recharge.id });
    });

    it('refuses: not completed, nil with a cost, another currency, a recharge not for the tenant or above the cost, and a recharge without rent.manage', async () => {
      const open = await started(a);
      expect((await as('owner').action(`/api/v1/work-orders/${open.id}/close`, open.version, { actualCost: ghs('1'), costResponsibility: 'landlord' })).status).toBe(422);
      const wo = await completed(a);
      const tryClose = async (body: Body, who = 'owner') => as(who).action(`/api/v1/work-orders/${wo.id}/close`, (await record(wo.id)).version, body);
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'none' })).body.errors[0].code).toBe('nil');
      expect((await tryClose({ actualCost: { amount: '10.00', currency: 'XXX' }, costResponsibility: 'landlord' })).status).toBe(422);
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'landlord', recharge: { amount: '10.00' } })).body.errors[0].code).toBe('not-tenant');
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'tenant', recharge: { amount: '10.01' } })).body.errors[0].code).toBe('range');
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'tenant', recharge: { amount: '0' } })).body.errors[0].code).toBe('range');
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'landlord', makeUnitAvailable: true })).body.errors[0].code).toBe('not-under-maintenance');
      for (const who of ['tech1', 'agent', 'accountant']) expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'landlord' }, who)).status, who).toBe(403);
      // The office administrator closes work orders but does not manage rent: the recharge is refused and nothing is closed.
      expect((await tryClose({ actualCost: ghs('10.00'), costResponsibility: 'tenant', recharge: { amount: '10.00' } }, 'admin')).status).toBe(403);
      expect((await record(wo.id)).status).toBe('completed');
      expect((await act('close', wo.id, { actualCost: ghs('0'), costResponsibility: 'none' }, 'admin')).status).toBe('closed');
    });

    it('makes the unit available when it is "Under maintenance" for this work order', async () => {
      const place = await block();
      const reported = await as('owner').post('/api/v1/work-orders', { propertyId: place.propertyId, unitId: place.flat1, categoryCode: 'plumbing', title: 'Flood', description: 'Flooded', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      const triaged = await as('owner').action(`/api/v1/work-orders/${reported.body.id}/triage`, reported.body.version, { priorityCode: 'urgent', unitUnderMaintenance: true }).expect(200);
      expect(triaged.body.unitState).toMatchObject({ availability: 'under_maintenance', forWorkOrder: { id: reported.body.id } });
      await as('owner').action(`/api/v1/work-orders/${reported.body.id}/assignments`, triaged.body.version, { membershipId: members['tech1'] }).expect(200);
      await act('start', reported.body.id);
      await act('complete', reported.body.id, { note: 'Pumped out and dried' });
      const closed = await act('close', reported.body.id, { actualCost: ghs('500.00'), costResponsibility: 'insurance', makeUnitAvailable: true });
      expect(closed.unitState).toMatchObject({ availability: 'available', forWorkOrder: null });
      expect(await auditActions(place.flat1)).toContain('unit.availability_changed');
    });
  });

  describe('edges of assignment, quotes, approval, work and close', () => {
    it('refuses an insurance override for a member, scheduling finished work, bad quote dates and unknown quotes', async () => {
      const wo = await assigned(a);
      const override = await as('owner').action(`/api/v1/work-orders/${wo.id}/assignments`, wo.version, { membershipId: members['tech2'], insuranceOverrideReason: 'Urgent' });
      expect(override.body.errors[0]).toMatchObject({ field: 'insuranceOverrideReason', code: 'not-supplier' });
      const supplierId = await insuredSupplier();
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes`, { supplierContactId: supplierId, amount: ghs('10'), validUntil: '2027-02-30' })).body.errors[0].code).toBe('invalid');
      for (const path of ['accept', 'reject']) expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/quotes/${randomUUID()}/${path}`)).status, path).toBe(404);
      const done = await completed(a);
      const start = new Date(Date.now() + 86_400_000).toISOString();
      expect((await as('owner').post(`/api/v1/work-orders/${done.id}/schedule`, { scheduledStart: start, scheduledEnd: new Date(Date.now() + 90_000_000).toISOString() })).status).toBe(422);
    });

    it('refuses asking the landlord twice and an estimate in an unknown currency', async () => {
      const managed = await block('100');
      const wo = await assigned(managed);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, wo.version, { estimate: { amount: '500', currency: 'XXX' } })).status).toBe(422);
      const asked = await act('approval-requests', wo.id, { estimate: ghs('500.00') });
      expect(asked.status).toBe('awaiting_approval');
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/approval-requests`, asked.version)).status).toBe(422);
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/start`, asked.version)).body.detail).toContain('awaiting approval');
    });

    it('refuses completing unstarted work, photos on closed work, removing an unknown photo, and closing in another currency or without a lease', async () => {
      const notStarted = await assigned(a);
      expect((await as('owner').action(`/api/v1/work-orders/${notStarted.id}/complete`, notStarted.version, { note: 'Done' })).status).toBe(422);
      const wo = await started(a);
      expect((await as('owner').del(`/api/v1/work-orders/${wo.id}/photos/${randomUUID()}`)).status).toBe(404);
      await as('owner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { labourCost: '20.00', currency: 'GHS' }).expect(201);
      const done = await act('complete', wo.id, { note: 'Done' });
      expect((await as('owner').action(`/api/v1/work-orders/${wo.id}/close`, done.version, { actualCost: { amount: '20.00', currency: 'USD' }, costResponsibility: 'landlord' })).body.errors[0].code).toBe('currency');
      const closed = await act('close', wo.id, { actualCost: ghs('20.00'), costResponsibility: 'landlord' });
      expect((await as('owner').post(`/api/v1/work-orders/${wo.id}/photos`, { documentId: await photo(wo.id), stage: 'after' })).status).toBe(422);
      expect(closed.costSummary.workLogged).toEqual({ amount: '20.00', currency: 'GHS' });
      // Common areas: no lease to recharge.
      const reported = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, categoryCode: 'plumbing', title: 'Stairwell leak', description: 'Leak', source: 'phone', reportedBy: { kind: 'me' } }).expect(201);
      const triaged = await as('owner').action(`/api/v1/work-orders/${reported.body.id}/triage`, reported.body.version, { priorityCode: 'urgent' }).expect(200);
      await as('owner').action(`/api/v1/work-orders/${reported.body.id}/assignments`, triaged.body.version, { membershipId: members['tech1'] }).expect(200);
      await act('start', reported.body.id);
      const common = await act('complete', reported.body.id, { note: 'Sealed' });
      expect((await as('owner').action(`/api/v1/work-orders/${reported.body.id}/close`, common.version, { actualCost: ghs('50.00'), costResponsibility: 'tenant', recharge: { amount: '50.00' } })).body.errors[0].code).toBe('no-lease');
    });
  });

  describe('assignments end with the work order; isolation', () => {
    it('cancelling cancels the active assignment, so the supplier no longer blocks erasure', async () => {
      const supplier = await insuredSupplier();
      const wo = await assigned(a, { supplierContactId: supplier });
      await act('cancel', wo.id, { reason: 'Tenant fixed it' });
      const trail = (await as('owner').get(`/api/v1/work-orders/${wo.id}/assignments`).expect(200)).body as Body[];
      expect(trail.at(-1)).toMatchObject({ status: 'cancelled' });
      await fx.eraseContact(company.companyId, supplier);
    });

    it('another company reaches none of it', async () => {
      const wo = await started(a);
      for (const path of ['work-logs', 'photos']) expect((await as('otherOwner').get(`/api/v1/work-orders/${wo.id}/${path}`)).status, path).toBe(404);
      for (const [path, body] of [['hold', { reason: 'Parts' }], ['complete', { note: 'Done' }], ['close', { actualCost: ghs('1'), costResponsibility: 'landlord' }], ['reopen', { reason: 'Not fixed' }]] as const) {
        expect((await as('otherOwner').action(`/api/v1/work-orders/${wo.id}/${path}`, wo.version, body)).status, path).toBe(404);
      }
      expect((await as('otherOwner').post(`/api/v1/work-orders/${wo.id}/work-logs`, { notes: 'x' })).status).toBe(404);
    });
  });
});
