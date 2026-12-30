import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TENANT_NOT_FIXED } from '../src/maintenance/portal-repairs.service.js';
import { STORAGE, type StoragePort } from '../src/media/storage.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;
const nextPhone = () => `024${String(8700000 + counter++).padStart(7, '0')}`;
const ghs = (amount: string) => ({ amount, currency: 'GHS' });

/**
 * Phase 8 milestone M5: repairs in the tenant and landlord portals (PT-5,
 * PT-6, PL-3, PL-4; P8-D9, P8-D10) and the technician's jobs (TJ-1, TJ-2;
 * #10), on the same work orders and workflow as staff. Two tenants, two
 * landlords and two technicians in one company, and another company.
 */

/** Every primitive value in a response body, at any depth. */
function leafValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(leafValues);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(leafValues);
  return [value];
}
describe('M5: portal repairs, landlord approvals and technician jobs', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  const tokens: Record<string, string> = {};
  const members: Record<string, string> = {};
  const contacts: Record<string, string> = {};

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

  /** A portal sign-in for a contact (the invitation flow is tested in L5). */
  async function portalMember(name: string, contactId: string, roleKey: 'tenant' | 'landlord') {
    const user = await fx.db.insertInto('users').values({ email: `${name}-${fx.uniqueSuffix()}@portal.test`, displayName: name, status: 'active' }).returning('id').executeTakeFirstOrThrow();
    const role = await fx.db.selectFrom('roles').select('id').where('key', '=', roleKey).where('companyId', 'is', null).executeTakeFirstOrThrow();
    const membership = await fx.db
      .insertInto('companyMemberships')
      .values({ companyId: company.companyId, userId: user.id, roleId: role.id, membershipType: 'portal', contactId, status: 'active', mfaRequired: roleKey === 'landlord' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.linkIdentity(user.id, `m5-${name}-${company.companyId}`);
    tokens[name] = await t.idp.token({ sub: `m5-${name}-${company.companyId}`, amr: ['pwd', 'mfa'], authTime: Math.floor(Date.now() / 1000) });
    members[name] = membership.id;
  }

  async function document(entityId: string, typeCode: string, mime = 'application/pdf') {
    const doc = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: `${typeCode} ${counter++}`, documentTypeCode: typeCode, category: 'other' }).returning('id').executeTakeFirstOrThrow();
    const version = await fx.db
      .insertInto('documentVersions')
      .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'file', mimeType: mime, sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: 'clean', scannedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
    await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType: 'maintenance_request', entityId }).execute();
    return doc.id;
  }

  async function insuredSupplier() {
    const id = await contact(`Supplier ${randomUUID().slice(0, 6)}`);
    await fx.db.insertInto('contactRelationships').values({ companyId: company.companyId, contactId: id, relationshipType: 'supplier', status: 'active' }).execute();
    const doc = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: 'Insurance', documentTypeCode: 'insurance', category: 'compliance', expiresOn: '2099-01-01' }).returning('id').executeTakeFirstOrThrow();
    const version = await fx.db
      .insertInto('documentVersions')
      .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'p.pdf', mimeType: 'application/pdf', sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: 'clean', scannedAt: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
    await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType: 'contact', entityId: id }).execute();
    return id;
  }

  /** A property with two let flats; its landlord under a management agreement with a limit. */
  async function block(landlord: string, tenants: [string, string], limit = '200') {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', {
        name: `Portal Court ${counter}`, propertyTypeId: typeId, officeId: company.officeId,
        address: { countryCode: 'GH', addressLine1: `${counter++} Portal Road`, locality: 'Accra', adminArea1: 'Greater Accra' },
      })
      .expect(201);
    const units: string[] = [];
    const leases: string[] = [];
    for (const [index, label] of ['Flat 1', 'Flat 2'].entries()) {
      const unit = (await as('owner').post(`/api/v1/properties/${property.body.id}/units`, { unitLabel: label, unitTypeId: flatType }).expect(201)).body.id as string;
      units.push(unit);
      const lease = await fx.db
        .insertInto('leases')
        .values({ companyId: company.companyId, reference: `LSE-M5-${fx.uniqueSuffix()}`, unitId: unit, jurisdictionCode: 'GH', leaseType: 'periodic', status: 'active', startDate: '2026-01-01', currencyCode: 'GHS', rentAmount: '3000', rentFrequency: 'monthly', signedAt: new Date() })
        .returning('id')
        .executeTakeFirstOrThrow();
      await fx.db.insertInto('leaseParties').values({ companyId: company.companyId, leaseId: lease.id, contactId: contacts[tenants[index]!]!, partyRole: 'tenant', isPrimary: true }).execute();
      leases.push(lease.id);
    }
    await fx.db
      .insertInto('managementAgreements')
      .values({ companyId: company.companyId, reference: `MA-M5-${counter++}`, landlordContactId: contacts[landlord]!, propertyId: property.body.id, serviceLevel: 'fully_managed', status: 'active', currencyCode: 'GHS', feeBasis: 'one_off', feeFixedAmount: '100', startDate: '2026-01-01', expenseApprovalLimit: limit })
      .execute();
    return { propertyId: property.body.id as string, flat1: units[0]!, flat2: units[1]!, lease1: leases[0]!, lease2: leases[1]! };
  }

  const staffRecord = async (id: string) => (await as('owner').get(`/api/v1/work-orders/${id}`).expect(200)).body as Body;
  async function staff(path: string, id: string, body: Body = {}) {
    const res = await as('owner').action(`/api/v1/work-orders/${id}/${path}`, (await staffRecord(id)).version, body);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body as Body;
  }
  async function tenantReport(who: string, leaseId: string, title = 'Leaking tap') {
    const res = await as(who).post('/api/v1/portal/tenant/repairs', { leaseId, categoryCode: 'plumbing', title, description: 'The kitchen tap drips all night', accessInstructions: 'Key with the caretaker', tenantAvailability: 'Weekday mornings', permissionToEnter: true });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Body;
  }
  const auditActions = async (entityId: string) =>
    (await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', entityId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.action);

  let a: Awaited<ReturnType<typeof block>>;
  let b: Awaited<ReturnType<typeof block>>;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    const now = Math.floor(Date.now() / 1000);
    const people = {
      pm: await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] }),
      tech1: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
      tech2: await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] }),
    };
    for (const [name, member] of Object.entries(people)) members[name] = member.membershipId;
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ...Object.entries(people).map(([name, member]) => [name, member.userId, company.companyId] as const),
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m5-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m5-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    for (const name of ['abena', 'kwesi', 'efua', 'yaw', 'kofi', 'ama']) contacts[name] = await contact(`${name} ${randomUUID().slice(0, 4)}`);
    a = await block('kofi', ['abena', 'kwesi']);
    b = await block('ama', ['efua', 'yaw']);
    await portalMember('abena', contacts['abena']!, 'tenant');
    await portalMember('kwesi', contacts['kwesi']!, 'tenant');
    await portalMember('efua', contacts['efua']!, 'tenant');
    await portalMember('kofi', contacts['kofi']!, 'landlord');
    await portalMember('ama', contacts['ama']!, 'landlord');
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  describe('tenant portal (PT-5, PT-6)', () => {
    it('reports a problem on a running tenancy: untriaged, from the portal, seen by staff and only by them and the tenant', async () => {
      const options = (await as('abena').get('/api/v1/portal/tenant/repairs/options').expect(200)).body;
      expect(options.places).toEqual([{ leaseId: a.lease1, property: { id: a.propertyId, name: expect.any(String) }, unit: { id: a.flat1, name: 'Flat 1' } }]);
      expect(options.categories.map((c: Body) => c.code)).toContain('plumbing');
      const repair = await tenantReport('abena', a.lease1);
      expect(repair).toMatchObject({ status: 'reported', reportedBy: 'you', unit: { id: a.flat1 }, accessInstructions: 'Key with the caretaker', cost: null, approval: null, canConfirm: false });
      const record = await staffRecord(repair.id);
      expect(record).toMatchObject({ source: 'tenant_portal', reportedBy: { kind: 'contact', id: contacts['abena'] }, priority: null, lease: { id: a.lease1 } });
      expect(await auditActions(repair.id)).toContain('maintenance.reported');
      expect((await as('abena').get('/api/v1/portal/tenant/repairs').expect(200)).body.data.map((r: Body) => r.id)).toContain(repair.id);
      // The neighbour and another landlord's tenant see nothing of it.
      for (const who of ['kwesi', 'efua']) {
        expect((await as(who).get(`/api/v1/portal/tenant/repairs/${repair.id}`)).status, who).toBe(404);
        expect((await as(who).get('/api/v1/portal/tenant/repairs').expect(200)).body.data.map((r: Body) => r.id), who).not.toContain(repair.id);
      }
      // A tenant reports only on their own running tenancy.
      expect((await as('abena').post('/api/v1/portal/tenant/repairs', { leaseId: a.lease2, categoryCode: 'plumbing', title: 'x', description: 'x' })).body.errors[0].code).toBe('not-running');
      expect((await as('abena').post('/api/v1/portal/tenant/repairs', { leaseId: a.lease1, categoryCode: 'unicorns', title: 'x', description: 'x' })).status).toBe(422);
      // Portal members do not use staff endpoints.
      expect((await as('abena').get('/api/v1/work-orders')).status).toBe(403);
      expect((await as('abena').get(`/api/v1/work-orders/${repair.id}`)).status).toBe(403);
    });

    it('shows tenant-audience updates and the visit, never internal notes, costs or quotes; messages go to the agency', async () => {
      const repair = await tenantReport('abena', a.lease1, 'Broken window');
      await staff('triage', repair.id, { priorityCode: 'urgent' });
      const start = new Date(Date.now() + 86_400_000).toISOString();
      const end = new Date(Date.now() + 90_000_000).toISOString();
      await staff('assignments', repair.id, { membershipId: members['tech1'], scheduledStart: start, scheduledEnd: end });
      await as('owner').post(`/api/v1/work-orders/${repair.id}/updates`, { body: 'Glazier booked for tomorrow', visibility: 'tenant' }).expect(201);
      await as('owner').post(`/api/v1/work-orders/${repair.id}/updates`, { body: 'Internal: charge the tenant?', visibility: 'internal' }).expect(201);
      await as('owner').post(`/api/v1/work-orders/${repair.id}/updates`, { body: 'For the landlord only', visibility: 'landlord' }).expect(201);
      await as('owner').post(`/api/v1/work-orders/${repair.id}/quotes`, { supplierContactId: await insuredSupplier(), amount: ghs('150.00') }).expect(201);
      const seen = (await as('abena').get(`/api/v1/portal/tenant/repairs/${repair.id}`).expect(200)).body;
      expect(seen.updates.map((u: Body) => [u.author, u.body])).toEqual([['agency', 'Glazier booked for tomorrow']]);
      expect(seen.visit).toEqual({ start, end });
      expect(seen.assignee).toEqual(expect.any(String));
      expect(seen.timeline.map((x: Body) => x.status)).toEqual(['reported', 'assigned']);
      expect(seen).not.toHaveProperty('estimate');
      expect(seen.cost).toBeNull();
      // No value in the response is the quote amount: not the number, and no string holding it as a
      // standalone amount ('150', '150.00', 'GHS 150', 'Quote: 150.00'). The match needs no letter,
      // digit, dot, colon or hyphen just before it and no letter or digit just after, so timestamps
      // (08:21:25.150Z, which failed main CI on fd0093a), UUIDs and references such as WO-2026-000150
      // cannot cause a false failure.
      const quoteInText = /(?<![\w.:-])150(?:\.\d{1,2})?(?!\w)/;
      const isQuoteAmount = (value: unknown) => value === 150 || (typeof value === 'string' && quoteInText.test(value));
      expect(leafValues(seen).filter(isQuoteAmount)).toEqual([]);
      const messaged = await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/messages`, { body: 'I will be home after 10' });
      expect(messaged.status, JSON.stringify(messaged.body)).toBe(201);
      expect(messaged.body.updates.at(-1)).toMatchObject({ author: 'you', body: 'I will be home after 10' });
      const staffUpdates = (await as('owner').get(`/api/v1/work-orders/${repair.id}/updates`).expect(200)).body as Body[];
      expect(staffUpdates.at(-1)).toMatchObject({ visibility: 'tenant', author: { kind: 'contact', id: contacts['abena'] } });
    });

    it('confirms completed work, once; "not fixed" reopens it with the tenant\'s words as their message', async () => {
      for (const fixed of [true, false]) {
        const repair = await tenantReport('abena', a.lease1, fixed ? 'Door handle' : 'Shower');
        await staff('triage', repair.id, { priorityCode: 'routine' });
        await staff('assignments', repair.id, { membershipId: members['tech1'] });
        expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: true })).status).toBe(422);
        await staff('start', repair.id);
        await staff('complete', repair.id, { note: 'Fixed it' });
        expect((await as('abena').get(`/api/v1/portal/tenant/repairs/${repair.id}`).expect(200)).body.canConfirm).toBe(true);
        if (fixed) {
          const confirmed = await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: true });
          expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
          expect(confirmed.body.tenantConfirmedAt).not.toBeNull();
          expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: true })).status).toBe(422);
          expect((await staffRecord(repair.id)).tenantConfirmedAt).not.toBeNull();
          expect(await auditActions(repair.id)).toContain('maintenance.tenant_confirmed');
        } else {
          expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: false })).status).toBe(422);
          const reopened = await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: false, reason: 'Still no hot water' });
          expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
          expect(reopened.body.status).toBe('in_progress');
          expect(reopened.body.updates.at(-1)).toMatchObject({ author: 'you', body: 'Still no hot water' });
          const record = await staffRecord(repair.id);
          expect(record).toMatchObject({ status: 'in_progress', reopenReason: TENANT_NOT_FIXED, completionNote: null });
        }
        // The neighbour cannot confirm it.
        expect((await as('kwesi').post(`/api/v1/portal/tenant/repairs/${repair.id}/confirm`, { fixed: true })).status).toBe(404);
      }
    });

    it('uploads a photo of the repair through the document pipeline; others see it once scanned clean', async () => {
      const repair = await tenantReport('abena', a.lease1, 'Damp patch');
      const file = Buffer.from(`fake-jpeg-${randomUUID()}`);
      const sha256 = createHash('sha256').update(file).digest('hex');
      expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads`, { fileName: 'damp.pdf', contentType: 'application/pdf', size: file.length, sha256 })).status).toBe(422);
      const ticket = await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads`, { fileName: 'damp.jpg', contentType: 'image/jpeg', size: file.length, sha256 });
      expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
      expect((await fetch(ticket.body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: file })).status).toBe(200);
      expect((await as('kwesi').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${ticket.body.id}/confirm`, {})).status).toBe(404);
      const confirmed = await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${ticket.body.id}/confirm`, { caption: 'Behind the wardrobe' });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
      expect(confirmed.body).toEqual([expect.objectContaining({ stage: 'evidence', caption: 'Behind the wardrobe', mine: true })]);
      const documentId = confirmed.body[0].document.id as string;
      const staffPhotos = (await as('owner').get(`/api/v1/work-orders/${repair.id}/photos`).expect(200)).body as Body[];
      expect(staffPhotos[0]).toMatchObject({ document: { id: documentId }, addedBy: { id: contacts['abena'] } });
      // The landlord sees it only once the scan has passed.
      expect((await as('kofi').get(`/api/v1/portal/landlord/repairs/${repair.id}`).expect(200)).body.photos).toEqual([]);
      // M6: a repair photo opens from the portal only once clean, for those who see the repair.
      expect((await as('kofi').post(`/api/v1/portal/documents/${documentId}/download`)).status).toBe(404);
      await fx.db.updateTable('documentVersions').set({ scanStatus: 'clean', scannedAt: new Date() }).where('documentId', '=', documentId).execute();
      expect((await as('kofi').get(`/api/v1/portal/landlord/repairs/${repair.id}`).expect(200)).body.photos).toEqual([expect.objectContaining({ mine: false, caption: 'Behind the wardrobe' })]);
      expect((await as('kofi').post(`/api/v1/portal/documents/${documentId}/download`).expect(201)).body.url).toEqual(expect.any(String));
      expect((await as('abena').post(`/api/v1/portal/documents/${documentId}/download`).expect(201)).body.url).toEqual(expect.any(String));
      expect((await as('ama').post(`/api/v1/portal/documents/${documentId}/download`)).status).toBe(404);
      expect((await as('efua').post(`/api/v1/portal/documents/${documentId}/download`)).status).toBe(404);
      expect(await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', documentId).where('action', '=', 'document.viewed').execute()).toHaveLength(2);
    });
  });

  describe('landlord portal (PL-3, PL-4)', () => {
    it('sees repairs on their properties without tenant names, landlord updates only, and the cost once closed; reports on common areas', async () => {
      const repair = await tenantReport('kwesi', a.lease2, 'Light out');
      const seen = (await as('kofi').get(`/api/v1/portal/landlord/repairs/${repair.id}`).expect(200)).body;
      expect(seen).toMatchObject({ reportedBy: 'tenant', accessInstructions: null, tenantAvailability: null, cost: null });
      expect(JSON.stringify(seen)).not.toContain(contacts['kwesi']);
      expect((await as('ama').get(`/api/v1/portal/landlord/repairs/${repair.id}`)).status).toBe(404);
      expect((await as('kofi').get(`/api/v1/portal/tenant/repairs/${repair.id}`)).status).toBe(404);
      const common = await as('kofi').post('/api/v1/portal/landlord/repairs', { propertyId: a.propertyId, categoryCode: 'electrical', title: 'Stair lights', description: 'The stair lights are out' });
      expect(common.status, JSON.stringify(common.body)).toBe(201);
      expect(common.body).toMatchObject({ unit: null, reportedBy: 'you' });
      expect((await staffRecord(common.body.id)).source).toBe('landlord_portal');
      expect((await as('kofi').post('/api/v1/portal/landlord/repairs', { propertyId: b.propertyId, categoryCode: 'electrical', title: 'x', description: 'x' })).body.errors[0].code).toBe('not-yours');
      await as('kofi').post(`/api/v1/portal/landlord/repairs/${repair.id}/messages`, { body: 'Please use the usual electrician' }).expect(201);
      expect((await as('kwesi').get(`/api/v1/portal/tenant/repairs/${repair.id}`).expect(200)).body.updates).toEqual([]);
      // Closed: the landlord sees what it cost and who pays.
      await staff('triage', repair.id, { priorityCode: 'routine' });
      await staff('assignments', repair.id, { membershipId: members['tech1'] });
      await staff('start', repair.id);
      await staff('complete', repair.id, { note: 'New bulb' });
      await staff('close', repair.id, { actualCost: ghs('15.00'), costResponsibility: 'landlord' });
      expect((await as('kofi').get(`/api/v1/portal/landlord/repairs/${repair.id}`).expect(200)).body.cost).toEqual({ actualCost: { amount: '15.00', currency: 'GHS' }, responsibility: 'landlord' });
      expect((await as('kwesi').get(`/api/v1/portal/tenant/repairs/${repair.id}`).expect(200)).body.cost).toBeNull();
    });

    it('approves or rejects in the portal (P8-D9): only their own work orders, a reason to reject, the quote rejected with it', async () => {
      async function awaiting(amount: string) {
        const repair = await tenantReport('abena', a.lease1, `Boiler ${amount}`);
        await staff('triage', repair.id, { priorityCode: 'urgent' });
        await staff('assignments', repair.id, { membershipId: members['tech1'] });
        const quote = (await as('owner').post(`/api/v1/work-orders/${repair.id}/quotes`, { supplierContactId: await insuredSupplier(), amount: ghs(amount), documentId: await document(repair.id, 'quote') }).expect(201)).body.at(-1);
        await as('owner').post(`/api/v1/work-orders/${repair.id}/quotes/${quote.id}/accept`).expect(200);
        await staff('approval-requests', repair.id);
        return { id: repair.id as string, quoteId: quote.id as string };
      }
      const first = await awaiting('900.00');
      const second = await awaiting('950.00');
      const list = (await as('kofi').get('/api/v1/portal/landlord/approvals').expect(200)).body as Body[];
      const item = list.find((row) => row.workOrder.id === first.id)!;
      expect(item).toMatchObject({ amount: { amount: '900.00' }, limit: { amount: '200.00' }, basis: 'quote', supplier: expect.stringContaining('Supplier') });
      expect(item.quoteDocument).not.toBeNull();
      expect((await as('kofi').post(`/api/v1/portal/documents/${item.quoteDocument.id}/download`).expect(201)).body.url).toEqual(expect.any(String));
      expect((await as('abena').post(`/api/v1/portal/documents/${item.quoteDocument.id}/download`)).status).toBe(404);
      expect((await as('ama').get('/api/v1/portal/landlord/approvals').expect(200)).body.map((row: Body) => row.workOrder.id)).not.toContain(first.id);
      expect((await as('ama').post(`/api/v1/portal/landlord/approvals/${first.id}`, { decision: 'approved' })).status).toBe(404);
      expect((await as('abena').post(`/api/v1/portal/landlord/approvals/${first.id}`, { decision: 'approved' })).status).toBe(403);
      expect((await as('kofi').post(`/api/v1/portal/landlord/approvals/${first.id}`, { decision: 'rejected' })).body.errors[0].field).toBe('reason');
      const approved = await as('kofi').post(`/api/v1/portal/landlord/approvals/${first.id}`, { decision: 'approved' });
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      expect(approved.body).toMatchObject({ status: 'assigned', approval: { status: 'approved', amount: { amount: '900.00' } } });
      const record = await staffRecord(first.id);
      expect(record.approval).toMatchObject({ status: 'approved', landlord: { id: contacts['kofi'] }, recordedBy: null, cleared: true });
      expect(record.canStart).toBe(true);
      expect((await as('kofi').post(`/api/v1/portal/landlord/approvals/${first.id}`, { decision: 'rejected', reason: 'Changed my mind' })).status).toBe(422);
      const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', first.id).where('action', '=', 'maintenance.approved').executeTakeFirstOrThrow();
      expect(audit.metadata).toMatchObject({ portal: true, landlordContactId: contacts['kofi'] });
      const rejected = await as('kofi').post(`/api/v1/portal/landlord/approvals/${second.id}`, { decision: 'rejected', reason: 'Get a second quote' });
      expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
      const quotes = (await as('owner').get(`/api/v1/work-orders/${second.id}/quotes`).expect(200)).body as Body[];
      expect(quotes.find((q) => q.id === second.quoteId)!.status).toBe('rejected');
      expect((await staffRecord(second.id)).approval).toMatchObject({ status: 'rejected', decisionReason: 'Get a second quote' });
    });
  });

  describe('technician jobs (TJ-1, TJ-2)', () => {
    it('lists the technician\'s active jobs by visit then due time, with access and who to call; nothing of other technicians\' work', async () => {
      const later = await tenantReport('kwesi', a.lease2, 'Fridge');
      const sooner = await tenantReport('kwesi', a.lease2, 'Cooker');
      for (const [repair, days] of [[later, 3], [sooner, 1]] as const) {
        await staff('triage', repair.id, { priorityCode: 'routine' });
        await staff('assignments', repair.id, { membershipId: members['tech2'], scheduledStart: new Date(Date.now() + days * 86_400_000).toISOString(), scheduledEnd: new Date(Date.now() + days * 86_400_000 + 3_600_000).toISOString() });
      }
      const mine = (await as('tech2').get('/api/v1/me/jobs').expect(200)).body;
      const ids = mine.jobs.map((j: Body) => j.id);
      expect(ids.indexOf(sooner.id)).toBeLessThan(ids.indexOf(later.id));
      expect((await as('tech1').get('/api/v1/me/jobs').expect(200)).body.jobs.map((j: Body) => j.id)).not.toContain(sooner.id);
      const job = (await as('tech2').get(`/api/v1/me/jobs/${sooner.id}`).expect(200)).body;
      expect(job).toMatchObject({ accessInstructions: 'Key with the caretaker', permissionToEnter: true, contactForAccess: { name: expect.any(String), phone: expect.stringMatching(/^\+233/) }, canStart: true });
      expect(job.address).toEqual(expect.stringContaining('Portal Road'));
      expect(job).not.toHaveProperty('approval');
      expect(job).not.toHaveProperty('costSummary');
      expect((await as('tech1').get(`/api/v1/me/jobs/${sooner.id}`)).status).toBe(404);
      // W8-R1: showing the reporter's phone is audited, each time; a staff reporter has no phone shown and no audit.
      expect((await auditActions(sooner.id)).filter((action) => action === 'maintenance.job_viewed')).toHaveLength(1);
      // Updates: internal and tenant, not landlord.
      await as('owner').post(`/api/v1/work-orders/${sooner.id}/updates`, { body: 'Bring a spare element', visibility: 'internal' }).expect(201);
      await as('owner').post(`/api/v1/work-orders/${sooner.id}/updates`, { body: 'Landlord note', visibility: 'landlord' }).expect(201);
      expect((await as('tech2').get(`/api/v1/me/jobs/${sooner.id}`).expect(200)).body.updates.map((u: Body) => u.body)).toEqual(['Bring a spare element']);
      // Done today, then gone once closed.
      await as('tech2').action(`/api/v1/work-orders/${sooner.id}/start`, job.version).expect(200);
      await as('tech2').action(`/api/v1/work-orders/${sooner.id}/complete`, (await staffRecord(sooner.id)).version, { note: 'Element replaced' }).expect(200);
      const after = (await as('tech2').get('/api/v1/me/jobs').expect(200)).body;
      expect(after.jobs.map((j: Body) => j.id)).not.toContain(sooner.id);
      expect(after.doneToday.map((j: Body) => j.id)).toContain(sooner.id);
      await staff('close', sooner.id, { actualCost: ghs('0'), costResponsibility: 'none' });
      expect((await as('tech2').get('/api/v1/me/jobs').expect(200)).body.doneToday.map((j: Body) => j.id)).not.toContain(sooner.id);
      expect((await as('tech2').get(`/api/v1/me/jobs/${sooner.id}`)).status).toBe(404);
      expect((await as('abena').get('/api/v1/me/jobs')).status).toBe(403);
    });
  });

  describe('edges', () => {
    it('offers only running tenancies and the landlord\'s properties and units; nothing to someone without either', async () => {
      const landlordOptions = (await as('kofi').get('/api/v1/portal/landlord/repairs/options').expect(200)).body;
      expect(landlordOptions.places.map((p: Body) => p.unit?.id ?? null)).toEqual([null, a.flat1, a.flat2]);
      for (const [name, role] of [['nolease', 'tenant'], ['noland', 'landlord']] as const) {
        contacts[name] = await contact(name);
        await portalMember(name, contacts[name], role);
        expect((await as(name).get(`/api/v1/portal/${role}/repairs/options`).expect(200)).body.places, name).toEqual([]);
        expect((await as(name).get(`/api/v1/portal/${role}/repairs`).expect(200)).body.data, name).toEqual([]);
      }
    });

    it('validates where a problem is reported', async () => {
      expect((await as('abena').post('/api/v1/portal/tenant/repairs', { categoryCode: 'plumbing', title: 'x', description: 'x' })).body.errors[0]).toMatchObject({ field: 'leaseId', code: 'required' });
      expect((await as('kofi').post('/api/v1/portal/landlord/repairs', { categoryCode: 'plumbing', title: 'x', description: 'x' })).body.errors[0]).toMatchObject({ field: 'propertyId', code: 'required' });
      expect((await as('kofi').post('/api/v1/portal/landlord/repairs', { propertyId: a.propertyId, unitId: b.flat1, categoryCode: 'plumbing', title: 'x', description: 'x' })).body.errors[0]).toMatchObject({ field: 'unitId', code: 'not-yours' });
    });

    it('says who reported it, filters open and closed repairs and pages through them', async () => {
      const byLandlord = await as('kofi').post('/api/v1/portal/landlord/repairs', { propertyId: a.propertyId, unitId: a.flat2, categoryCode: 'plumbing', title: 'Roof gutter', description: 'Overflowing' });
      expect(byLandlord.status, JSON.stringify(byLandlord.body)).toBe(201);
      expect((await staffRecord(byLandlord.body.id)).lease).toMatchObject({ id: a.lease2 });
      const byAgency = (await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, unitId: a.flat2, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'Meter check', description: 'Annual' }).expect(201)).body;
      const seen = async (id: string) => (await as('kwesi').get(`/api/v1/portal/tenant/repairs/${id}`).expect(200)).body.reportedBy;
      expect(await seen(byLandlord.body.id)).toBe('landlord');
      expect(await seen(byAgency.id)).toBe('agency');
      await staff('cancel', byAgency.id, { reason: 'Duplicate' });
      const open = (await as('kwesi').get('/api/v1/portal/tenant/repairs?filter[open]=true&limit=100').expect(200)).body.data.map((r: Body) => r.id);
      const done = (await as('kwesi').get('/api/v1/portal/tenant/repairs?filter[open]=false&limit=100').expect(200)).body.data.map((r: Body) => r.id);
      expect(open).toContain(byLandlord.body.id);
      expect(open).not.toContain(byAgency.id);
      expect(done).toContain(byAgency.id);
      const first = (await as('kwesi').get('/api/v1/portal/tenant/repairs?limit=1').expect(200)).body;
      expect(first.data).toHaveLength(1);
      const second = (await as('kwesi').get(`/api/v1/portal/tenant/repairs?limit=1&cursor=${encodeURIComponent(first.page.nextCursor)}`).expect(200)).body;
      expect(second.data[0].id).not.toBe(first.data[0].id);
      // Closed or cancelled: no more messages or photos.
      expect((await as('kwesi').post(`/api/v1/portal/tenant/repairs/${byAgency.id}/messages`, { body: 'Hello?' })).status).toBe(422);
      expect((await as('kwesi').post(`/api/v1/portal/tenant/repairs/${byAgency.id}/photo-uploads/${randomUUID()}/confirm`, {})).status).toBe(422);
      // The technician sees who reported a staff job, without a phone number, and when it is due.
      const job = await as('owner').post('/api/v1/work-orders', { propertyId: a.propertyId, reportedBy: { kind: 'me' }, source: 'staff', categoryCode: 'plumbing', title: 'Pump', description: 'Noisy' }).expect(201);
      await staff('triage', job.body.id, { priorityCode: 'routine' });
      await staff('assignments', job.body.id, { membershipId: members['tech1'] });
      const detail = (await as('tech1').get(`/api/v1/me/jobs/${job.body.id}`).expect(200)).body;
      expect(detail).toMatchObject({ contactForAccess: { name: expect.any(String), phone: null }, visit: null, unit: null });
      expect(await auditActions(job.body.id)).not.toContain('maintenance.job_viewed');
      expect((await as('tech1').get('/api/v1/me/jobs').expect(200)).body.jobs.find((j: Body) => j.id === job.body.id).dueAt).not.toBeNull();
    });

    it('checks the upload is there, confirms it once, and links the photo once', async () => {
      const repair = await tenantReport('abena', a.lease1, 'Cracked tile');
      const file = Buffer.from(`fake-png-${randomUUID()}`);
      const sha256 = createHash('sha256').update(file).digest('hex');
      const ticket = (await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads`, { fileName: 'tile.png', contentType: 'image/png', size: file.length, sha256 }).expect(201)).body;
      expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${ticket.id}/confirm`, {})).status).toBe(422);
      // A stored object of another size (the signed URL binds the length, so it is written past it) cancels the upload:
      // the ProblemError is returned, so the cancellation is kept.
      const session = await fx.db.selectFrom('documentUploadSessions').select('storageKey').where('id', '=', ticket.id).executeTakeFirstOrThrow();
      await t.app.get<StoragePort>(STORAGE).write(session.storageKey, Buffer.concat([file, Buffer.from('x')]), 'image/png');
      expect((await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${ticket.id}/confirm`, {})).status).toBe(422);
      expect((await fx.db.selectFrom('documentUploadSessions').select('status').where('id', '=', ticket.id).executeTakeFirstOrThrow()).status).toBe('cancelled');
      const again = (await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads`, { fileName: 'tile.png', contentType: 'image/png', size: file.length, sha256 }).expect(201)).body;
      await fetch(again.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: file });
      await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${again.id}/confirm`, {}).expect(201);
      const twice = (await as('abena').post(`/api/v1/portal/tenant/repairs/${repair.id}/photo-uploads/${again.id}/confirm`, {}).expect(201)).body;
      expect(twice).toHaveLength(1);
      expect(twice[0].caption).toBeNull();
      // The landlord adds photos the same way.
      const landlordTicket = (await as('kofi').post(`/api/v1/portal/landlord/repairs/${repair.id}/photo-uploads`, { fileName: 'tile.jpg', contentType: 'image/jpeg', size: file.length, sha256 }).expect(201)).body;
      expect((await as('kofi').post(`/api/v1/portal/landlord/repairs/${repair.id}/photo-uploads/${landlordTicket.id}/confirm`, {})).status).toBe(422);
      expect((await as('ama').post(`/api/v1/portal/landlord/repairs/${repair.id}/photo-uploads`, { fileName: 'tile.jpg', contentType: 'image/jpeg', size: file.length, sha256 })).status).toBe(404);
    });

    it('asks the landlord about an estimate; a co-owner who is not on the agreement sees nothing to decide', async () => {
      const repair = await tenantReport('abena', a.lease1, 'Water heater');
      await staff('triage', repair.id, { priorityCode: 'urgent' });
      await staff('assignments', repair.id, { membershipId: members['tech1'] });
      await staff('approval-requests', repair.id, { estimate: ghs('400.00') });
      const item = ((await as('kofi').get('/api/v1/portal/landlord/approvals').expect(200)).body as Body[]).find((row) => row.workOrder.id === repair.id)!;
      expect(item).toMatchObject({ basis: 'estimate', amount: { amount: '400.00' }, supplier: null, quoteDocument: null });
      const withQuote = await tenantReport('abena', a.lease1, 'Gate motor');
      await staff('triage', withQuote.id, { priorityCode: 'urgent' });
      await staff('assignments', withQuote.id, { membershipId: members['tech1'] });
      const quote = (await as('owner').post(`/api/v1/work-orders/${withQuote.id}/quotes`, { supplierContactId: await insuredSupplier(), amount: ghs('700.00') }).expect(201)).body.at(-1);
      await as('owner').post(`/api/v1/work-orders/${withQuote.id}/quotes/${quote.id}/accept`).expect(200);
      await staff('approval-requests', withQuote.id);
      expect(((await as('kofi').get('/api/v1/portal/landlord/approvals').expect(200)).body as Body[]).find((row) => row.workOrder.id === withQuote.id)).toMatchObject({ basis: 'quote', quoteDocument: null, supplier: expect.any(String) });
      // Ama co-owns the block: she sees its repairs, but the decision is Kofi's under the agreement.
      await fx.db.insertInto('propertyOwnerships').values({ companyId: company.companyId, propertyId: a.propertyId, ownerContactId: contacts['ama']!, sharePercent: '50', effectiveFrom: '2026-01-01' }).execute();
      expect((await as('ama').get(`/api/v1/portal/landlord/repairs/${repair.id}`).expect(200)).body.status).toBe('awaiting_approval');
      expect(((await as('ama').get('/api/v1/portal/landlord/approvals').expect(200)).body as Body[]).map((row) => row.workOrder.id)).not.toContain(repair.id);
      expect((await as('ama').post(`/api/v1/portal/landlord/approvals/${repair.id}`, { decision: 'approved' })).status).toBe(403);
    });
  });

  describe('isolation', () => {
    it('another company reaches none of it', async () => {
      const repair = await tenantReport('abena', a.lease1, 'Isolation check');
      expect((await as('otherOwner').get(`/api/v1/work-orders/${repair.id}`)).status).toBe(404);
      expect((await as('otherOwner').get('/api/v1/me/jobs').expect(200)).body.jobs).toEqual([]);
      expect((await as('otherOwner').get(`/api/v1/portal/tenant/repairs/${repair.id}`)).status).toBe(403);
    });
  });
});
