import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let counter = 0;

/**
 * Phase 8 milestone M6: what the screens needed from the API — the property's
 * time zone on work orders and jobs (§11), one supplier by contact (X-C4), and
 * a work order reported from an inspection item carrying its photos (X-I4).
 */
describe('M6: API support for the maintenance screens', () => {
  let t: TestApp;
  let fx: Fixtures;
  let company: Company;
  let other: Company;
  const tokens: Record<string, string> = {};
  let propertyId = '';
  let unitId = '';
  let otherUnitId = '';

  const as = (who: string) => {
    const companyId = who === 'otherOwner' ? other.companyId : company.companyId;
    const auth = <T extends { auth: (token: string, options: { type: 'bearer' }) => T; set: (name: string, value: string) => T }>(req: T) =>
      req.auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyId);
    return {
      get: (path: string) => auth(t.http.get(path)),
      post: (path: string, body: object = {}) => auth(t.http.post(path)).send(body),
      put: (path: string, version: number, body: object) => auth(t.http.put(path)).set('If-Match', `"${version}"`).send(body),
      patch: (path: string, version: number, body: object) => auth(t.http.patch(path)).set('If-Match', `"${version}"`).send(body),
    };
  };

  /** A clean image document of the inspection, linked to one of its items (as the inspection screens do). */
  async function itemPhoto(inspectionId: string, itemId: string, scan: 'clean' | 'pending' = 'clean') {
    const doc = await fx.db.insertInto('documents').values({ companyId: company.companyId, title: `Photo ${counter++}`, documentTypeCode: 'inspection_photo', category: 'media' }).returning('id').executeTakeFirstOrThrow();
    const version = await fx.db
      .insertInto('documentVersions')
      .values({ companyId: company.companyId, documentId: doc.id, versionNo: 1, fileName: 'photo.png', mimeType: 'image/png', sizeBytes: '10', checksumSha256: createHash('sha256').update(doc.id).digest(), storageKey: `test/${doc.id}`, scanStatus: scan, scannedAt: scan === 'clean' ? new Date() : null })
      .returning('id')
      .executeTakeFirstOrThrow();
    await fx.db.updateTable('documents').set({ currentVersionId: version.id }).where('id', '=', doc.id).execute();
    await fx.db.insertInto('documentLinks').values({ companyId: company.companyId, documentId: doc.id, entityType: 'inspection', entityId: inspectionId }).execute();
    const current = (await as('owner').get(`/api/v1/inspections/${inspectionId}`).expect(200)).body as Body;
    const linked = await t.http
      .post(`/api/v1/inspections/${inspectionId}/items/${itemId}/photos`)
      .auth(tokens['owner']!, { type: 'bearer' })
      .set('X-Company-Id', company.companyId)
      .set('If-Match', `"${current.version}"`)
      .send({ documentId: doc.id, caption: 'Cracked pane' });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    return doc.id;
  }

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    company = await fx.company();
    other = await fx.company();
    const now = Math.floor(Date.now() / 1000);
    const tech = await fx.member(company.companyId, { roleKey: 'maintenance_staff', officeIds: [company.officeId] });
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['tech', tech.userId, company.companyId],
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `m6-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `m6-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
    }
    tokens['techMembership'] = tech.membershipId;
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment_building').executeTakeFirstOrThrow()).id;
    const flatType = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'apartment').executeTakeFirstOrThrow()).id;
    const property = await as('owner')
      .post('/api/v1/properties', { name: 'Screen Court', propertyTypeId: typeId, officeId: company.officeId, address: { countryCode: 'GH', addressLine1: '1 Screen Road', locality: 'Accra', adminArea1: 'Greater Accra' } })
      .expect(201);
    propertyId = property.body.id;
    unitId = (await as('owner').post(`/api/v1/properties/${propertyId}/units`, { unitLabel: 'Flat 1', unitTypeId: flatType }).expect(201)).body.id;
    otherUnitId = (await as('owner').post(`/api/v1/properties/${propertyId}/units`, { unitLabel: 'Flat 2', unitTypeId: flatType }).expect(201)).body.id;
  });

  afterAll(async () => {
    await fx?.close();
    await t?.close();
  });

  it("names the property's time zone on work orders, the list and the technician's jobs", async () => {
    const created = await as('owner').post('/api/v1/work-orders', { propertyId, unitId, reportedBy: { kind: 'me' }, source: 'phone', categoryCode: 'plumbing', title: 'Tap', description: 'Drips' }).expect(201);
    expect(created.body.timezone).toBe('Africa/Accra');
    const listed = (await as('owner').get(`/api/v1/work-orders?filter[propertyId]=${propertyId}`).expect(200)).body.data as Body[];
    expect(listed.every((row) => row.timezone === 'Africa/Accra')).toBe(true);
    const triaged = await t.http.post(`/api/v1/work-orders/${created.body.id}/triage`).auth(tokens['owner']!, { type: 'bearer' }).set('X-Company-Id', company.companyId).set('If-Match', `"${created.body.version}"`).send({ priorityCode: 'routine' }).expect(200);
    await t.http.post(`/api/v1/work-orders/${created.body.id}/assignments`).auth(tokens['owner']!, { type: 'bearer' }).set('X-Company-Id', company.companyId).set('If-Match', `"${triaged.body.version}"`).send({ membershipId: tokens['techMembership'] }).expect(200);
    const jobs = (await as('tech').get('/api/v1/me/jobs').expect(200)).body;
    expect(jobs.jobs.find((job: Body) => job.id === created.body.id)).toMatchObject({ timezone: 'Africa/Accra' });
    expect((await as('tech').get(`/api/v1/me/jobs/${created.body.id}`).expect(200)).body.timezone).toBe('Africa/Accra');
  });

  it('lists one supplier by contact for the contact record (X-C4); staff only', async () => {
    const supplierContact = async (name: string, phone: string) => {
      const created = (await as('owner').post('/api/v1/contacts', { contactType: 'person', displayName: `${name} ${randomUUID().slice(0, 4)}`, primaryPhone: phone }).expect(201)).body as Body;
      await fx.db.insertInto('contactRelationships').values({ companyId: company.companyId, contactId: created.id, relationshipType: 'supplier', status: 'active' }).execute();
      return created;
    };
    const supplier = await supplierContact('Fixit', '0249900001');
    const another = await supplierContact('Other', '0249900002');
    const one = (await as('owner').get(`/api/v1/suppliers?filter[contactId]=${supplier.id}`).expect(200)).body.data as Body[];
    expect(one).toEqual([expect.objectContaining({ id: supplier.id, insurance: { status: 'missing', expiresOn: null }, openJobs: 0 })]);
    expect((await as('owner').get(`/api/v1/suppliers?filter[contactId]=${supplier.id},${another.id}`).expect(200)).body.data).toHaveLength(2);
    expect((await as('owner').get(`/api/v1/suppliers?filter[contactId]=${randomUUID()}`).expect(200)).body.data).toEqual([]);
    expect((await as('owner').get('/api/v1/suppliers?filter[contactId]=nonsense')).status).toBe(422);
    expect((await as('otherOwner').get(`/api/v1/suppliers?filter[contactId]=${supplier.id}`).expect(200)).body.data).toEqual([]);
  });

  it("reports from an inspection item with the item's clean photos as before photos (X-I4)", async () => {
    let inspection = (await as('owner').post('/api/v1/inspections', { propertyId, unitId, inspectionType: 'periodic', scheduledAt: '2026-06-01T09:00:00Z' }).expect(201)).body as Body;
    inspection = (await as('owner').put(`/api/v1/inspections/${inspection.id}/items`, inspection.version, { items: [{ area: 'Living room', item: 'Window', conditionCode: 'damaged', actionRequired: true }, { area: 'Hall', item: 'Door', conditionCode: 'good' }] }).expect(200)).body;
    inspection = (await as('owner').patch(`/api/v1/inspections/${inspection.id}`, inspection.version, { action: 'start' }).expect(200)).body;
    const window = inspection.items[0];
    const clean = await itemPhoto(inspection.id, window.id);
    await itemPhoto(inspection.id, window.id, 'pending');
    const body = { propertyId, unitId, reportedBy: { kind: 'me' }, source: 'inspection', categoryCode: 'doors_windows_locks', title: 'Living room · Window', description: 'Cracked pane', inspectionItemId: window.id };

    const codes = (res: { body: Body }) => (res.body.errors ?? []).map((e: Body) => `${e.field}:${e.code}`);
    expect(codes(await as('owner').post('/api/v1/work-orders', { ...body, source: 'phone' }))).toEqual(['source:not-inspection']);
    expect(codes(await as('owner').post('/api/v1/work-orders', { ...body, unitId: otherUnitId }))).toEqual(['inspectionItemId:other-place']);
    expect(codes(await as('owner').post('/api/v1/work-orders', { ...body, inspectionItemId: randomUUID() }))).toEqual(['inspectionItemId:not-found']);

    const created = await as('owner').post('/api/v1/work-orders', body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const photos = (await as('owner').get(`/api/v1/work-orders/${created.body.id}/photos`).expect(200)).body as Body[];
    expect(photos).toEqual([expect.objectContaining({ document: expect.objectContaining({ id: clean }), stage: 'before', caption: null })]);
    // The same document, now of both records; the inspection keeps its own link and caption.
    const links = await fx.db.selectFrom('documentLinks').select(['entityType', 'entityId']).where('documentId', '=', clean).orderBy('entityType').execute();
    expect(links).toEqual([{ entityType: 'inspection', entityId: inspection.id }, { entityType: 'maintenance_request', entityId: created.body.id }]);
    const audit = await fx.db.selectFrom('auditLogs').select('metadata').where('entityId', '=', created.body.id).where('action', '=', 'maintenance.photo_added').executeTakeFirstOrThrow();
    expect(audit.metadata).toMatchObject({ documentIds: [clean], stage: 'before', fromInspectionItem: window.id });

    // An item without photos reports without any; another company never reaches the item.
    const door = inspection.items[1];
    const plain = await as('owner').post('/api/v1/work-orders', { ...body, title: 'Hall · Door', inspectionItemId: door.id }).expect(201);
    expect((await as('owner').get(`/api/v1/work-orders/${plain.body.id}/photos`).expect(200)).body).toEqual([]);
    const elsewhere = await as('otherOwner').post('/api/v1/work-orders', { ...body });
    expect(elsewhere.status).toBe(422);
  });
});
