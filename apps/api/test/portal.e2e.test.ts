import { randomBytes, randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashToken, PortalInvitationsService } from '../src/portal/portal-invitations.service.js';
import { createWorker } from '../src/worker/create-worker.js';
import type { Worker } from '../src/worker/worker.js';
import { createTestApp, type TestApp } from './support/app.js';
import { Fixtures } from './support/fixtures.js';
import { pdf, sha256Hex } from './support/media-files.js';

type Company = Awaited<ReturnType<Fixtures['company']>>;
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
let counter = 0;
const nextPhone = () => `024${String(8500000 + counter++).padStart(7, '0')}`;
const ghs = (amount: string) => ({ amount, currency: 'GHS' });
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Phase 7 milestone L5: the tenant and landlord portals (PS-1, PT-1..PT-4,
 * PL-1, PL-2, PD-1), portal invitations (PI-1) and payment instructions
 * (P7-D12, P7-D13, W7-D4). What a portal user sees is decided by the
 * contact-keyed row policies (migration 0040); these tests drive the API as
 * the tenants, guarantor and landlords would.
 */
describe('L5: portals', () => {
  let t: TestApp;
  let fx: Fixtures;
  let worker: Worker;
  let closeWorker: () => Promise<void>;
  let invitations: PortalInvitationsService;
  let company: Company;
  let other: Company;
  let account: string;
  let usdAccount: string;
  let closedAccount: string;
  const tokens: Record<string, string> = {};
  const companyOf: Record<string, string> = {};

  const as = (who: string) => {
    const auth = <T extends { auth: (token: string, options: { type: 'bearer' }) => T; set: (name: string, value: string) => T }>(req: T) =>
      req.auth(tokens[who]!, { type: 'bearer' }).set('X-Company-Id', companyOf[who] ?? company.companyId);
    return {
      get: (path: string) => auth(t.http.get(path)),
      post: (path: string, body: object = {}) => auth(t.http.post(path)).send(body),
      put: (path: string, body: object) => auth(t.http.put(path)).send(body),
      delete: (path: string) => auth(t.http.delete(path)),
      action: (path: string, version: number, body: object = {}) => auth(t.http.post(path)).set('If-Match', `"${version}"`).send(body),
    };
  };
  const codes = (res: { body: Body }) => (res.body.errors ?? []).map((e: Body) => `${e.field}:${e.code}`);
  const auditActions = async (entityId: string) =>
    (await fx.db.selectFrom('auditLogs').select('action').where('entityId', '=', entityId).orderBy('occurredAt').orderBy('entryNo').execute()).map((row) => row.action);
  const outbox = async (aggregateId: string) =>
    (await fx.db.selectFrom('outboxEvents').select(['eventType', 'payload']).where('aggregateId', '=', aggregateId).orderBy('occurredAt').orderBy('entryNo').execute());

  async function contact(name: string, email: string | null = `${randomUUID().slice(0, 8)}@portal.test`, who = 'owner') {
    const res = await as(who).post('/api/v1/contacts', { contactType: 'person', displayName: name, primaryPhone: nextPhone(), ...(email ? { primaryEmail: email } : {}) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { id: res.body.id as string, email };
  }

  async function property(owner: string, who = 'owner', officeId = company.officeId, companyId = company.companyId) {
    const typeId = (await fx.db.selectFrom('propertyTypes').select('id').where('companyId', 'is', null).where('code', '=', 'villa').executeTakeFirstOrThrow()).id;
    const created = await as(who).post('/api/v1/properties', {
      name: `Portal Villa ${counter}`, propertyTypeId: typeId, officeId, createWholePropertyUnit: true,
      address: { countryCode: 'GH', addressLine1: `${counter++} Portal Road`, locality: 'Accra', adminArea1: 'Greater Accra' },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const unitId = (await fx.db.selectFrom('units').select('id').where('propertyId', '=', created.body.id).executeTakeFirstOrThrow()).id;
    await fx.db.insertInto('propertyOwnerships').values({ companyId, propertyId: created.body.id, ownerContactId: owner, effectiveFrom: '2020-01-01', ownershipType: 'legal_owner' }).execute();
    return { id: created.body.id as string, unitId };
  }

  async function leaseAct(id: string, action: string, body: object = {}, who = 'owner') {
    const lease = (await as(who).get(`/api/v1/leases/${id}`).expect(200)).body as Body;
    const res = await as(who).action(`/api/v1/leases/${id}/${action}`, lease.version, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }

  async function lease(unitId: string, parties: { contactId: string; partyRole: string; isPrimary?: boolean; portalAccess?: boolean }[], who = 'owner', deposit?: string) {
    const created = await as(who).post('/api/v1/leases', {
      unitId, leaseType: 'fixed_term', startDate: '2026-06-01', endDate: '2027-05-31', rent: ghs('3000.00'), rentFrequency: 'monthly', rentDueDay: 1, parties,
      ...(deposit ? { deposit: ghs(deposit) } : {}),
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await leaseAct(created.body.id, 'send-for-signature', {}, who);
    await leaseAct(created.body.id, 'activate', { signedOn: '2026-05-20' }, who);
    return created.body.id as string;
  }

  /** Invites the contact, delivers the invitation (a token is issued) and accepts it signed in as the person. */
  const subjects: Record<string, string> = {};
  async function onboard(name: string, contactId: string, email: string, options: { mfa?: boolean; staff?: string } = {}) {
    const invited = await as(options.staff ?? 'owner').post(`/api/v1/contacts/${contactId}/portal-invitations`, {});
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    const token = await invitations.issueToken(company.companyId, invited.body.invitation.id);
    // The same person signs in with the same identity-provider account each time.
    const subject = (subjects[name] ??= `portal-${name}-${randomUUID()}`);
    const signIn = await t.idp.token({ sub: subject, email, emailVerified: true, amr: options.mfa ? ['pwd', 'mfa'] : ['pwd'], authTime: Math.floor(Date.now() / 1000) });
    const accepted = await t.http.post('/api/v1/portal-invitations/accept').auth(signIn, { type: 'bearer' }).send({ token });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    tokens[name] = signIn;
    return { invitationId: invited.body.invitation.id as string, subject, accepted: accepted.body as Body };
  }

  async function pay(leaseId: string, payer: string, amount = '3000.00') {
    const charge = await fx.db.selectFrom('rentCharges').select('id').where('leaseId', '=', leaseId).where('chargeType', '=', 'rent').where('status', '=', 'posted').orderBy('dueDate').executeTakeFirstOrThrow();
    const receipt = await as('owner').post('/api/v1/payments', { payerContactId: payer, leaseId, bankAccountId: account, methodCode: 'bank_transfer', amount: ghs(amount), receivedOn: today() }).expect(201);
    await as('owner').post(`/api/v1/payments/${receipt.body.id}/allocations`, { allocatedOn: today(), lines: [{ rentChargeId: charge.id, amount: ghs(amount) }] }).expect(201);
    return receipt.body.id as string;
  }

  async function uploadDocument(entityType: string, entityId: string, title = 'Tenancy agreement', options: { scan?: boolean; csv?: boolean } = {}) {
    const file = options.csv ? Buffer.from('date,description,amount\r\n2026-06-01,Rent,3000.00\r\n') : pdf();
    const contentType = options.csv ? 'text/csv' : 'application/pdf';
    const ticket = await as('owner').post('/api/v1/documents/uploads', {
      entityType, entityId, title, documentTypeCode: options.csv ? 'bank_statement' : 'lease', isSigned: false,
      fileName: options.csv ? 'statement.csv' : 'agreement.pdf', contentType, size: file.length, sha256: sha256Hex(file),
    });
    expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
    expect((await fetch(ticket.body.uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file })).status).toBe(200);
    const confirmed = await as('owner').post(`/api/v1/documents/uploads/${ticket.body.id}/confirm`).expect(201);
    if (options.scan ?? true) await worker.runOnce();
    return confirmed.body.id as string;
  }

  // The cast of S1: Ama and Kofi rent the first villa (Yaw guarantees it); Efua rents the second; Nana owns both; Kwame owns a third.
  const people: Record<string, { id: string; email: string | null }> = {};
  let villa: { id: string; unitId: string };
  let villa2: { id: string; unitId: string };
  let villa3: { id: string; unitId: string };
  let villa3Office: string;
  let leaseA: string;
  let leaseB: string;
  let leaseC: string;
  let otherLease: string;

  beforeAll(async () => {
    t = await createTestApp();
    fx = new Fixtures();
    ({ worker, close: closeWorker } = createWorker(t.config, silent, { scheduleEveryMs: 0, jobTypes: ['document.scan'] }));
    invitations = t.app.get(PortalInvitationsService);
    company = await fx.company();
    other = await fx.company();
    const secondOffice = await fx.office(company.companyId, `P5${randomUUID().slice(0, 4)}`);
    const pm = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [company.officeId] });
    const farPm = await fx.member(company.companyId, { roleKey: 'property_manager', officeIds: [secondOffice.id] });
    const agent = await fx.member(company.companyId, { roleKey: 'agent', officeIds: [company.officeId] });
    const admin = await fx.member(company.companyId, { roleKey: 'office_admin', officeIds: [company.officeId] });
    const now = Math.floor(Date.now() / 1000);
    for (const [name, userId, companyId] of [
      ['owner', company.ownerUserId, company.companyId],
      ['pm', pm.userId, company.companyId],
      ['farPm', farPm.userId, company.companyId],
      ['agent', agent.userId, company.companyId],
      ['admin', admin.userId, company.companyId],
      ['otherOwner', other.ownerUserId, other.companyId],
    ] as const) {
      await fx.linkIdentity(userId, `l5-${name}-${companyId}`);
      tokens[name] = await t.idp.token({ sub: `l5-${name}-${companyId}`, amr: ['pwd', 'mfa'], authTime: now });
      companyOf[name] = companyId;
    }
    account = (await fx.db.insertInto('bankAccounts').values({ companyId: company.companyId, name: 'Client account', accountPurpose: 'client_money', countryCode: 'GH', currencyCode: 'GHS' }).returning('id').executeTakeFirstOrThrow()).id;
    usdAccount = (await fx.db.insertInto('bankAccounts').values({ companyId: company.companyId, name: 'USD account', accountPurpose: 'client_money', countryCode: 'GH', currencyCode: 'USD' }).returning('id').executeTakeFirstOrThrow()).id;
    closedAccount = (await fx.db.insertInto('bankAccounts').values({ companyId: company.companyId, name: 'Old account', accountPurpose: 'client_money', countryCode: 'GH', currencyCode: 'GHS', isActive: false }).returning('id').executeTakeFirstOrThrow()).id;
    await as('owner').put('/api/v1/settings/lettings', { chargeLeadDays: 14, requireSignedLease: false }).expect(200);

    for (const name of ['Ama', 'Kofi', 'Yaw', 'Efua', 'Nana', 'Kwame']) people[name] = await contact(`${name} ${randomUUID().slice(0, 4)}`);
    people['NoEmail'] = await contact('No Email', null);
    villa = await property(people['Nana']!.id);
    villa2 = await property(people['Nana']!.id);
    villa3Office = secondOffice.id;
    villa3 = await property(people['Kwame']!.id, 'owner', secondOffice.id);
    leaseA = await lease(villa.unitId, [
      { contactId: people['Ama']!.id, partyRole: 'tenant', isPrimary: true },
      { contactId: people['Kofi']!.id, partyRole: 'co_tenant' },
      { contactId: people['Yaw']!.id, partyRole: 'guarantor' },
    ], 'owner', '6000.00');
    leaseB = await lease(villa2.unitId, [
      { contactId: people['Efua']!.id, partyRole: 'tenant', isPrimary: true },
      { contactId: people['NoEmail'].id, partyRole: 'co_tenant', portalAccess: false },
    ]);
    leaseC = await lease(villa3.unitId, [{ contactId: people['NoEmail'].id, partyRole: 'tenant', isPrimary: true }], 'owner', '6000.00');
    await worker.runRentSchedule(company.companyId);

    // The other company: a tenancy whose records must never show up here.
    await as('otherOwner').put('/api/v1/settings/lettings', { chargeLeadDays: 14, requireSignedLease: false }).expect(200);
    const otherLandlord = await contact('Other landlord', null, 'otherOwner');
    const otherTenant = await contact('Other tenant', null, 'otherOwner');
    const otherVilla = await property(otherLandlord.id, 'otherOwner', other.officeId, other.companyId);
    otherLease = await lease(otherVilla.unitId, [{ contactId: otherTenant.id, partyRole: 'tenant', isPrimary: true }], 'otherOwner');
  });

  afterAll(async () => {
    await closeWorker();
    await fx.close();
    await t.close();
  });

  describe('payment instructions (P7-D12)', () => {
    it('keeps instructions for active company accounts and shows them with the account name', async () => {
      const bad = await as('owner').put('/api/v1/settings/lettings', {
        chargeLeadDays: 14,
        requireSignedLease: false,
        paymentInstructions: [
          { bankAccountId: randomUUID(), text: 'Pay here' },
          { bankAccountId: closedAccount, text: 'Pay here' },
          { bankAccountId: account, text: 'Pay into the client account' },
          { bankAccountId: account, text: 'Again' },
          { bankAccountId: usdAccount, text: '   ' },
        ],
      });
      expect(bad.status).toBe(422);
      expect(codes(bad)).toEqual(['paymentInstructions.0:not-found', 'paymentInstructions.1:inactive', 'paymentInstructions.3:duplicate', 'paymentInstructions.4:empty']);
      expect((await as('agent').put('/api/v1/settings/lettings', { chargeLeadDays: 14, requireSignedLease: false, paymentInstructions: [] })).status).toBe(403);

      const saved = await as('owner').put('/api/v1/settings/lettings', {
        chargeLeadDays: 14,
        requireSignedLease: false,
        paymentInstructions: [
          { bankAccountId: account, text: 'Pay by bank transfer to account 0012345678 at Ecobank.' },
          { bankAccountId: usdAccount, text: 'USD transfers only.' },
        ],
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.paymentInstructions).toEqual([
        { bankAccountId: account, bankAccountName: 'Client account', currency: 'GHS', text: 'Pay by bank transfer to account 0012345678 at Ecobank.' },
        { bankAccountId: usdAccount, bankAccountName: 'USD account', currency: 'USD', text: 'USD transfers only.' },
      ]);
      expect((await as('owner').get('/api/v1/settings/lettings').expect(200)).body.paymentInstructions).toHaveLength(2);
    });
  });

  describe('invitations (PI-1)', () => {
    it('shows staff what the portal would show and which portal an invitation opens', async () => {
      const ama = (await as('owner').get(`/api/v1/contacts/${people['Ama']!.id}/portal-access`).expect(200)).body;
      expect(ama).toMatchObject({ contactId: people['Ama']!.id, membership: null, invitation: null, landlordProperties: [], invitablePortal: 'tenant' });
      expect(ama.leases).toEqual([{ id: leaseA, reference: expect.any(String), capacity: 'tenant' }]);
      const nana = (await as('owner').get(`/api/v1/contacts/${people['Nana']!.id}/portal-access`).expect(200)).body;
      expect(nana.invitablePortal).toBe('landlord');
      expect(nana.landlordProperties.map((p: Body) => p.id).sort()).toEqual([villa.id, villa2.id].sort());
      // The landlord sees the leases of their units too (landlord capacity).
      expect(nana.leases.map((l: Body) => l.capacity)).toEqual(['landlord', 'landlord']);
      expect((await as('otherOwner').get(`/api/v1/contacts/${people['Ama']!.id}/portal-access`)).status).toBe(404);
    });

    it('refuses an invitation without an email address, with nothing to show, or without portal.invite', async () => {
      const lonely = await contact('Lonely Person');
      expect((await as('owner').post(`/api/v1/contacts/${lonely.id}/portal-invitations`, {})).status).toBe(422);
      const noEmail = await as('owner').post(`/api/v1/contacts/${people['NoEmail']!.id}/portal-invitations`, {});
      expect(noEmail.status).toBe(422);
      expect(codes(noEmail)).toEqual(['email:required']);
      expect((await as('agent').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, {})).status).toBe(403);
      // Office scope covers the offices of the properties the portal would show: Kwame's villa is in the second office.
      expect((await as('farPm').get(`/api/v1/contacts/${people['Kwame']!.id}/portal-access`).expect(200)).body.invitablePortal).toBe('landlord');
      expect((await as('farPm').get(`/api/v1/contacts/${people['Ama']!.id}/portal-access`)).status).toBe(404);
      expect((await as('farPm').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, {})).status).toBe(404);
    });

    it('invites, delivers with a token kept only as a hash, and accepts with the invited, verified address', async () => {
      const invited = await as('pm').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, {});
      expect(invited.status, JSON.stringify(invited.body)).toBe(201);
      expect(invited.body.invitation).toMatchObject({ portal: 'tenant', email: people['Ama']!.email, state: 'open', issuedAt: null });
      const id = invited.body.invitation.id as string;
      expect(new Date(invited.body.invitation.expiresAt).getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
      expect((await as('pm').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, {})).status).toBe(409);
      expect(await auditActions(id)).toEqual(['portal.invitation_created']);
      expect(await outbox(id)).toEqual([expect.objectContaining({ eventType: 'portal.invitation_created', payload: expect.objectContaining({ invitationId: id }) })]);
      // The token never travels in the event.
      expect(JSON.stringify((await outbox(id))[0]!.payload)).not.toMatch(/token/i);

      const first = await invitations.issueToken(company.companyId, id);
      await as('pm').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations/resend`).expect(200);
      const token = await invitations.issueToken(company.companyId, id);
      const stored = await fx.db.selectFrom('invitations').select(['tokenHash', 'issuedAt']).where('id', '=', id).executeTakeFirstOrThrow();
      expect(stored.issuedAt).not.toBeNull();
      expect(stored.tokenHash!.toString('utf8')).not.toContain(token);

      const subject = `portal-ama-${randomUUID()}`;
      const unverified = await t.idp.token({ sub: subject, email: people['Ama']!.email!, emailVerified: false });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(unverified, { type: 'bearer' }).send({ token })).status).toBe(403);
      const wrongAddress = await t.idp.token({ sub: subject, email: 'someone.else@portal.test', emailVerified: true });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(wrongAddress, { type: 'bearer' }).send({ token })).status).toBe(403);
      expect((await t.http.post('/api/v1/portal-invitations/accept').send({ token })).status).toBe(401);
      const signIn = await t.idp.token({ sub: subject, email: people['Ama']!.email!.toUpperCase(), emailVerified: true });
      // The earlier link stopped working when the invitation was delivered again.
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(signIn, { type: 'bearer' }).send({ token: first })).status).toBe(404);

      const accepted = await t.http.post('/api/v1/portal-invitations/accept').auth(signIn, { type: 'bearer' }).send({ token });
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      expect(accepted.body).toMatchObject({ companyId: company.companyId, portal: 'tenant', mfaRequired: false });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(signIn, { type: 'bearer' }).send({ token })).status).toBe(422);
      tokens['Ama'] = signIn;
      subjects['Ama'] = subject;

      const access = (await as('owner').get(`/api/v1/contacts/${people['Ama']!.id}/portal-access`).expect(200)).body;
      expect(access.membership).toMatchObject({ status: 'active', portal: 'tenant', mfaRequired: false });
      expect(access.invitation.state).toBe('accepted');
      expect(await auditActions(id)).toEqual(['portal.invitation_created', 'portal.invitation_resent', 'portal.invitation_accepted']);
      const user = await fx.db.selectFrom('users').select(['status', 'email']).where('id', '=', (await fx.db.selectFrom('companyMemberships').select('userId').where('id', '=', accepted.body.membershipId).executeTakeFirstOrThrow()).userId).executeTakeFirstOrThrow();
      expect(user).toEqual({ status: 'active', email: people['Ama']!.email });
      // The person has portal access already: a second invitation is refused.
      expect((await as('owner').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, {})).status).toBe(409);
    });

    it('refuses an expired, withdrawn or staff acceptance', async () => {
      const invited = await as('owner').post(`/api/v1/contacts/${people['Kofi']!.id}/portal-invitations`, { email: 'kofi.other@portal.test' }).expect(201);
      const token = await invitations.issueToken(company.companyId, invited.body.invitation.id);
      await as('owner').delete(`/api/v1/contacts/${people['Kofi']!.id}/portal-access`).expect(204);
      const kofi = await t.idp.token({ sub: `portal-kofi-${randomUUID()}`, email: 'kofi.other@portal.test', emailVerified: true });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(kofi, { type: 'bearer' }).send({ token })).status).toBe(422);
      await expect(invitations.issueToken(company.companyId, invited.body.invitation.id)).rejects.toThrow();

      // An invitation that has expired is closed when a new one is sent.
      // An invitation sent eight days ago (terms are immutable, so it is written as it was then).
      const againToken = randomBytes(32).toString('base64url');
      const tenantRole = (await fx.db.selectFrom('roles').select('id').where('key', '=', 'tenant').where('companyId', 'is', null).executeTakeFirstOrThrow()).id;
      const inviter = (await fx.db.selectFrom('companyMemberships').select('id').where('userId', '=', company.ownerUserId).where('companyId', '=', company.companyId).executeTakeFirstOrThrow()).id;
      const again = { body: { invitation: (await fx.db
        .insertInto('invitations')
        .values({
          companyId: company.companyId, email: 'kofi.other@portal.test', roleId: tenantRole, officeIds: sql<string[]>`'{}'::uuid[]`, contactId: people['Kofi']!.id, portal: 'tenant',
          invitedBy: inviter, createdAt: sql<Date>`now() - interval '8 days'`, expiresAt: sql<Date>`now() - interval '1 day'`, tokenHash: hashToken(againToken), issuedAt: sql<Date>`now() - interval '8 days'`,
        })
        .returning('id')
        .executeTakeFirstOrThrow()) } };
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(kofi, { type: 'bearer' }).send({ token: againToken })).status).toBe(422);
      expect((await as('owner').get(`/api/v1/contacts/${people['Kofi']!.id}/portal-access`).expect(200)).body.invitation.state).toBe('expired');
      expect((await as('owner').post(`/api/v1/contacts/${people['Kofi']!.id}/portal-invitations/resend`)).status).toBe(422);
      const fresh = await as('owner').post(`/api/v1/contacts/${people['Kofi']!.id}/portal-invitations`, { email: 'kofi.other@portal.test' }).expect(201);
      expect((await fx.db.selectFrom('invitations').select('revokedAt').where('id', '=', again.body.invitation.id).executeTakeFirstOrThrow()).revokedAt).not.toBeNull();

      // A staff member of the company cannot hold a portal membership there too.
      const staffEmail = (await fx.db.selectFrom('users').select('email').where('id', '=', company.ownerUserId).executeTakeFirstOrThrow()).email;
      await as('owner').delete(`/api/v1/contacts/${people['Kofi']!.id}/portal-access`).expect(204);
      const staffInvite = await as('owner').post(`/api/v1/contacts/${people['Kofi']!.id}/portal-invitations`, { email: staffEmail }).expect(201);
      const staffToken = await invitations.issueToken(company.companyId, staffInvite.body.invitation.id);
      const ownerSignIn = await t.idp.token({ sub: `l5-owner-${company.companyId}`, email: staffEmail, emailVerified: true });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(ownerSignIn, { type: 'bearer' }).send({ token: staffToken })).status).toBe(409);
      expect(fresh.body.invitation.id).not.toBe(staffInvite.body.invitation.id);
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(kofi, { type: 'bearer' }).send({ token: 'x'.repeat(43) })).status).toBe(404);
      await as('owner').delete(`/api/v1/contacts/${people['Kofi']!.id}/portal-access`).expect(204);
      expect((await as('owner').delete(`/api/v1/contacts/${people['Kofi']!.id}/portal-access`)).status).toBe(404);
    });
  });

  describe('tenant portal (PT-1..PT-4)', () => {
    let paymentId: string;

    beforeAll(async () => {
      await onboard('Kofi', people['Kofi']!.id, people['Kofi']!.email!);
      await onboard('Yaw', people['Yaw']!.id, people['Yaw']!.email!);
      await onboard('Efua', people['Efua']!.id, people['Efua']!.email!);
      paymentId = await pay(leaseA, people['Kofi']!.id);
    });

    it('PS-1: tells the person who they are, where, and what they see', async () => {
      const me = (await as('Ama').get('/api/v1/portal/me').expect(200)).body;
      expect(me).toMatchObject({ company: { id: company.companyId }, contact: { id: people['Ama']!.id }, portals: ['tenant'], mfaRequired: false, mfaOffered: true, accessEndedOn: null });
      expect(me.companies).toEqual([{ id: company.companyId, name: expect.any(String) }]);
      // Staff endpoints stay closed to portal users.
      expect((await as('Ama').get(`/api/v1/leases/${leaseA}`)).status).toBe(403);
      expect((await as('Ama').get('/api/v1/contacts')).status).toBe(403);
      // And portal endpoints are for portal users.
      expect((await as('owner').get('/api/v1/portal/tenant/home')).status).toBe(403);
    });

    it('PT-1: shows the tenancy card with balance, next due, how to pay and recent payments', async () => {
      const home = (await as('Ama').get('/api/v1/portal/tenant/home').expect(200)).body;
      expect(home.leases).toHaveLength(1);
      const card = home.leases[0];
      expect(card).toMatchObject({ id: leaseA, capacity: 'tenant', status: 'active', readOnly: false, rent: ghs('3000.00'), rentFrequency: 'monthly' });
      expect(card.tenantNames).toHaveLength(2);
      expect(card.paymentInstructions).toEqual([{ bankAccountName: 'Client account', text: 'Pay by bank transfer to account 0012345678 at Ecobank.', reference: card.reference }]);
      expect(card.recentPayments).toEqual([expect.objectContaining({ id: paymentId, amount: ghs('3000.00') })]);
      // The next due is the next charge already made; with a 14-day lead time there may be none yet.
      const due = await fx.db.selectFrom('rentCharges').select(sql<string>`due_date::text`.as('dueDate')).where('leaseId', '=', leaseA).where('dueDate', '>', today()).orderBy('dueDate').executeTakeFirst();
      expect(card.nextDue).toEqual(due ? { date: due.dueDate, amount: ghs('3000.00') } : null);
      // With a 40-day lead time the schedule always charges the next monthly rent, and the card names it.
      await as('owner').put('/api/v1/settings/lettings', { chargeLeadDays: 40, requireSignedLease: false }).expect(200);
      await worker.runRentSchedule(company.companyId);
      const next = await fx.db.selectFrom('rentCharges').select(sql<string>`due_date::text`.as('dueDate')).where('leaseId', '=', leaseA).where('dueDate', '>', today()).orderBy('dueDate').executeTakeFirstOrThrow();
      const later = (await as('Ama').get('/api/v1/portal/tenant/home').expect(200)).body.leases[0];
      expect(later.nextDue).toEqual({ date: next.dueDate, amount: ghs('3000.00') });
      expect(later.balance).toEqual(card.balance);
      expect(later.paymentInstructions).toHaveLength(1);
      const ledger = (await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseA}/ledger`).expect(200)).body;
      expect(ledger.balance).toEqual(card.balance);
      expect(ledger.entries.some((e: Body) => e.kind === 'payment' && e.paymentId === paymentId)).toBe(true);
      // L6: entries carry their parts, so the portal words them in its own language.
      const paid = ledger.entries.find((e: Body) => e.kind === 'payment' && e.paymentId === paymentId);
      expect(paid).toMatchObject({ paymentReference: expect.stringMatching(/^RCT-/), paymentStatus: 'cleared', chargeDescription: expect.any(String) });
      expect(ledger.entries.filter((e: Body) => e.kind === 'charge').every((e: Body) => e.paymentReference === null && e.chargeDescription === null)).toBe(true);
      // The co-tenant sees the same tenancy.
      expect((await as('Kofi').get('/api/v1/portal/tenant/home').expect(200)).body.leases.map((l: Body) => l.id)).toEqual([leaseA]);
    });

    it('PT-2/PT-4: the lease detail and a receipt; another tenancy is not found', async () => {
      const detail = (await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseA}`).expect(200)).body;
      expect(detail.parties.map((p: Body) => p.role).sort()).toEqual(['co_tenant', 'guarantor', 'landlord', 'tenant']);
      expect(detail.parties[0]).not.toHaveProperty('contactId');
      expect((await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseB}`)).status).toBe(404);
      expect((await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseB}/ledger`)).status).toBe(404);
      expect((await as('Efua').get(`/api/v1/portal/tenant/payments/${paymentId}/receipt`)).status).toBe(404);

      const receipt = (await as('Ama').get(`/api/v1/portal/tenant/payments/${paymentId}/receipt`).expect(200)).body;
      expect(receipt).toMatchObject({ id: paymentId, amount: ghs('3000.00'), unallocated: ghs('0.00'), payerName: null });
      expect(receipt.allocations).toEqual([expect.objectContaining({ amount: ghs('3000.00') })]);
      // The payer sees their own name on the receipt.
      expect((await as('Kofi').get(`/api/v1/portal/tenant/payments/${paymentId}/receipt`).expect(200)).body.payerName).toEqual(expect.stringContaining('Kofi'));
      expect(await auditActions(paymentId)).toContain('portal.receipt_viewed');
    });

    it('a guarantor sees the tenancy and its balance, but no payment details', async () => {
      const home = (await as('Yaw').get('/api/v1/portal/tenant/home').expect(200)).body;
      expect(home.leases).toEqual([expect.objectContaining({ id: leaseA, capacity: 'guarantor', nextDue: null, paymentInstructions: [], recentPayments: [] })]);
      expect((await as('Yaw').get(`/api/v1/portal/tenant/leases/${leaseA}/ledger`)).status).toBe(403);
      expect((await as('Yaw').get(`/api/v1/portal/tenant/payments/${paymentId}/receipt`)).status).toBe(403);
    });

    it('a tenant role has no landlord pages', async () => {
      expect((await as('Ama').get('/api/v1/portal/landlord/home')).status).toBe(403);
      expect((await as('Ama').get(`/api/v1/portal/landlord/properties/${villa.id}`)).status).toBe(403);
    });
  });

  describe('landlord portal (PL-1, PL-2; P7-D12)', () => {
    beforeAll(async () => {
      await onboard('Nana', people['Nana']!.id, people['Nana']!.email!, { mfa: true });
    });

    it('requires a second factor; the membership was opened with it required', async () => {
      const access = (await as('owner').get(`/api/v1/contacts/${people['Nana']!.id}/portal-access`).expect(200)).body;
      expect(access.membership).toMatchObject({ portal: 'landlord', mfaRequired: true });
      const nanaSub = (await fx.db.selectFrom('externalIdentities as ei').innerJoin('users as u', 'u.id', 'ei.userId').select('ei.subject').where('u.email', '=', people['Nana']!.email!).executeTakeFirstOrThrow()).subject;
      tokens['NanaNoMfa'] = await t.idp.token({ sub: nanaSub, amr: ['pwd'] });
      const refused = await as('NanaNoMfa').get('/api/v1/portal/landlord/home');
      expect(refused.status).toBe(403);
      expect(refused.body.type).toContain('mfa-required');
    });

    it("PL-1: the landlord's properties, units let and vacant, and this month's rent", async () => {
      const home = (await as('Nana').get('/api/v1/portal/landlord/home').expect(200)).body;
      expect(home.statementsAvailable).toBe(false);
      expect(home.properties.map((p: Body) => p.id).sort()).toEqual([villa.id, villa2.id].sort());
      const first = home.properties.find((p: Body) => p.id === villa.id);
      expect(first).toMatchObject({ units: 1, let: 1, vacant: 0 });
      expect(first.rentThisMonth).toEqual([expect.objectContaining({ currency: 'GHS', due: expect.any(Object), received: expect.any(Object), arrears: expect.any(Object) })]);
      expect((await as('Nana').get('/api/v1/portal/me').expect(200)).body).toMatchObject({ portals: ['landlord'], mfaRequired: true });
    });

    it('PL-2: one property with its tenancy and months; another landlord\'s property is not found', async () => {
      const detail = (await as('Nana').get(`/api/v1/portal/landlord/properties/${villa.id}`).expect(200)).body;
      expect(detail.units).toHaveLength(1);
      expect(detail.units[0].currentLease).toMatchObject({ id: leaseA, status: 'active', rent: ghs('3000.00') });
      expect(detail.units[0].currentLease.tenantNames).toHaveLength(2);
      // Months with rent due, newest first, within the last 12 (the lease began in June 2026).
      const months = detail.units[0].months as Body[];
      expect(months.length).toBeGreaterThan(0);
      expect(months.length).toBeLessThanOrEqual(12);
      expect(months.map((m) => m.month)).toEqual([...months.map((m) => m.month)].sort().reverse());
      expect(months.reduce((sum, m) => sum + Number(m.received.amount), 0)).toBe(3000);
      expect((await as('Nana').get(`/api/v1/portal/landlord/properties/${villa3.id}`)).status).toBe(404);
      // A landlord sees no tenant contact details, even of their own tenants.
      expect(JSON.stringify(detail)).not.toContain(people['Ama']!.email!);
    });

    it('a second landlord sees only their own property', async () => {
      await onboard('Kwame', people['Kwame']!.id, people['Kwame']!.email!, { mfa: true });
      const home = (await as('Kwame').get('/api/v1/portal/landlord/home').expect(200)).body;
      expect(home.properties.map((p: Body) => p.id)).toEqual([villa3.id]);
      expect((await as('Kwame').get(`/api/v1/portal/landlord/properties/${villa.id}`)).status).toBe(404);
      expect((await as('Kwame').get(`/api/v1/portal/tenant/leases/${leaseA}`)).status).toBe(404);
    });
  });

  describe('document shares (PD-1)', () => {
    let documentId: string;
    let shareId: string;

    beforeAll(async () => {
      documentId = await uploadDocument('lease', leaseA);
    });

    it('shares a clean document with a contact it concerns; the portal user lists and downloads it', async () => {
      expect((await as('Ama').get('/api/v1/portal/documents').expect(200)).body.data).toEqual([]);
      const unrelated = await as('owner').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Efua']!.id, permission: 'download' });
      expect(codes(unrelated)).toEqual(['contactId:unrelated']);
      expect(codes(await as('owner').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Ama']!.id, permission: 'download', expiresAt: '2020-01-01T00:00:00Z' }))).toEqual(['expiresAt:past']);
      expect((await as('agent').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Ama']!.id, permission: 'download' })).status).toBe(403);

      const shared = await as('pm').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Ama']!.id, permission: 'download' });
      expect(shared.status, JSON.stringify(shared.body)).toBe(201);
      shareId = shared.body.id;
      expect((await as('pm').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Ama']!.id, permission: 'view' })).status).toBe(409);
      await as('owner').post(`/api/v1/documents/${documentId}/shares`, { contactId: people['Nana']!.id, permission: 'view' }).expect(201);
      expect((await as('owner').get(`/api/v1/documents/${documentId}/shares`).expect(200)).body.data).toHaveLength(2);

      const list = (await as('Ama').get('/api/v1/portal/documents').expect(200)).body.data;
      expect(list).toEqual([expect.objectContaining({ id: documentId, permission: 'download', title: 'Tenancy agreement' })]);
      expect((await as('Ama').get('/api/v1/portal/tenant/home').expect(200)).body.sharedDocuments).toBe(1);
      const link = await as('Ama').post(`/api/v1/portal/documents/${documentId}/download`);
      expect(link.status, JSON.stringify(link.body)).toBe(201);
      expect(link.body.url).toContain('response-content-disposition=attachment');
      // Shared to view only: a link that opens in the browser, not an attachment. Not shared at all: not found.
      const view = await as('Nana').post(`/api/v1/portal/documents/${documentId}/download`).expect(201);
      expect(view.body.url).not.toContain('response-content-disposition');
      expect((await as('Nana').get('/api/v1/portal/documents').expect(200)).body.data).toEqual([expect.objectContaining({ id: documentId, permission: 'view' })]);
      expect((await as('Kofi').get('/api/v1/portal/documents').expect(200)).body.data).toEqual([]);
      expect((await as('Kofi').post(`/api/v1/portal/documents/${documentId}/download`)).status).toBe(404);
      expect(await auditActions(documentId)).toEqual(expect.arrayContaining(['document.shared', 'document.downloaded', 'document.viewed']));
    });

    it('revokes a share once; the document leaves the portal', async () => {
      const revoked = await as('owner').delete(`/api/v1/documents/${documentId}/shares/${shareId}`);
      expect(revoked.status).toBe(200);
      expect(revoked.body.revokedAt).not.toBeNull();
      expect((await as('owner').delete(`/api/v1/documents/${documentId}/shares/${shareId}`)).status).toBe(422);
      expect((await as('owner').delete(`/api/v1/documents/${documentId}/shares/${randomUUID()}`)).status).toBe(404);
      expect((await as('Ama').get('/api/v1/portal/documents').expect(200)).body.data).toEqual([]);
      expect((await as('Ama').post(`/api/v1/portal/documents/${documentId}/download`)).status).toBe(404);
    });
  });

  describe('isolation', () => {
    it("a portal user of one company sees nothing of another company's", async () => {
      expect((await as('Ama').get('/api/v1/portal/tenant/home').set('X-Company-Id', other.companyId)).status).toBe(403);
      expect((await as('Ama').get(`/api/v1/portal/tenant/leases/${otherLease}`)).status).toBe(404);
      expect((await as('Ama').get(`/api/v1/portal/tenant/leases/${otherLease}/ledger`)).status).toBe(404);
      expect((await as('Nana').get('/api/v1/portal/landlord/home').expect(200)).body.properties.map((p: Body) => p.id)).not.toContain(otherLease);
      expect((await as('otherOwner').get(`/api/v1/contacts/${people['Nana']!.id}/portal-access`)).status).toBe(404);
      expect((await as('otherOwner').post(`/api/v1/documents/${randomUUID()}/shares`, { contactId: people['Ama']!.id, permission: 'view' })).status).toBe(404);
    });
  });

  describe('edge cases', () => {
    it('the lease page shows its deposit and inspections; the statement shows adjustments', async () => {
      await as('owner').put(`/api/v1/leases/${leaseA}/deposit`, { holderType: 'agent', holdingAccountId: account }).expect(200);
      await as('owner').put(`/api/v1/leases/${leaseC}/deposit`, { holderType: 'agent', holdingAccountId: account }).expect(200);
      const scheduledAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
      await as('owner').post('/api/v1/inspections', { propertyId: villa.id, unitId: villa.unitId, leaseId: leaseA, inspectionType: 'periodic', scheduledAt }).expect(201);
      const unpaid = await fx.db.selectFrom('rentCharges').select('id').where('leaseId', '=', leaseA).where('chargeType', '=', 'rent').where('allocatedAmount', '=', '0').orderBy('dueDate').executeTakeFirstOrThrow();
      const adjusted = await as('owner').post(`/api/v1/rent-charges/${unpaid.id}/adjustments`, {
        direction: 'credit', amount: ghs('500.00'), adjustedOn: today(), reason: 'Broken water heater', approvedBy: company.ownerMembershipId,
      });
      expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(201);

      const detail = (await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseA}`).expect(200)).body;
      expect(detail.deposits).toEqual([expect.objectContaining({ status: 'expected', amount: ghs('6000.00'), protectedAt: null, receivedOn: null })]);
      expect(detail.inspections).toEqual([expect.objectContaining({ inspectionType: 'periodic', status: 'scheduled', completedAt: null, reportDocumentId: null })]);
      const ledger = (await as('Ama').get(`/api/v1/portal/tenant/leases/${leaseA}/ledger`).expect(200)).body;
      const adjustment = ledger.entries.find((e: Body) => e.kind === 'adjustment');
      expect(adjustment).toMatchObject({ adjustment: ghs('-500.00'), charge: null, paid: null, chargeDescription: expect.any(String), paymentReference: null });
      // The reason stays internal.
      expect(JSON.stringify(ledger)).not.toContain('water heater');
      const card = (await as('Ama').get('/api/v1/portal/tenant/home').expect(200)).body.leases[0];
      expect(ledger.balance).toEqual(card.balance);
      expect((await as('Ama').get(`/api/v1/portal/tenant/leases/${randomUUID()}`)).status).toBe(404);

      const kwame = (await as('Kwame').get(`/api/v1/portal/landlord/properties/${villa3.id}`).expect(200)).body;
      expect(kwame.units[0].currentLease.deposit).toMatchObject({ status: 'expected', amount: ghs('6000.00') });
      // A landlord's own tenancy page lists none of the leases they let.
      expect((await as('Kwame').get('/api/v1/portal/tenant/home').expect(200)).body.leases).toEqual([]);
    });

    it("shows a landlord's vacant property", async () => {
      const villa4 = await property(people['Kwame']!.id, 'owner', villa3Office);
      const home = (await as('Kwame').get('/api/v1/portal/landlord/home').expect(200)).body;
      expect(home.properties.find((p: Body) => p.id === villa4.id)).toMatchObject({ units: 1, let: 0, vacant: 1, rentThisMonth: [] });
      const detail = (await as('Kwame').get(`/api/v1/portal/landlord/properties/${villa4.id}`).expect(200)).body;
      expect(detail.units).toEqual([expect.objectContaining({ currentLease: null, months: [] })]);
      expect(detail.agreements).toEqual([]);
    });

    it('refuses to share a document still being checked, a bank account document, or with an unknown contact', async () => {
      const pending = await uploadDocument('lease', leaseA, 'Pending', { scan: false });
      expect((await as('owner').post(`/api/v1/documents/${pending}/shares`, { contactId: people['Ama']!.id, permission: 'view' })).status).toBe(422);
      await worker.runOnce();
      const statement = await uploadDocument('bank_account', account, 'Statement', { csv: true });
      expect((await as('owner').post(`/api/v1/documents/${statement}/shares`, { contactId: people['Ama']!.id, permission: 'view' })).status).toBe(422);
      const doc = await uploadDocument('lease', leaseA, 'Inventory');
      expect(codes(await as('owner').post(`/api/v1/documents/${doc}/shares`, { contactId: randomUUID(), permission: 'view' }))).toEqual(['contactId:not-found']);
      const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const shared = await as('owner').post(`/api/v1/documents/${doc}/shares`, { contactId: people['Kofi']!.id, permission: 'download', expiresAt }).expect(201);
      expect(shared.body.expiresAt).toBe(expiresAt);
      expect((await as('Kofi').get('/api/v1/portal/documents').expect(200)).body.data).toEqual([expect.objectContaining({ id: doc, expiresAt })]);
    });

    it('accepts with a pending user, refuses a locked or differently linked one, and an invitation with nothing left to show', async () => {
      const names = ['Abla', 'Lock', 'Dede', 'Esi'];
      for (const name of names) people[name] = await contact(`${name} ${randomUUID().slice(0, 4)}`);
      const villa5 = await property(people['Nana']!.id);
      const leaseE = await lease(villa5.unitId, [
        { contactId: people['Abla']!.id, partyRole: 'tenant', isPrimary: true },
        { contactId: people['Lock']!.id, partyRole: 'co_tenant' },
        { contactId: people['Dede']!.id, partyRole: 'occupant' },
        { contactId: people['Esi']!.id, partyRole: 'occupant' },
      ]);
      const accept = async (name: string, subject = `portal-${name}-${randomUUID()}`) => {
        const invited = await as('owner').post(`/api/v1/contacts/${people[name]!.id}/portal-invitations`, {}).expect(201);
        const token = await invitations.issueToken(company.companyId, invited.body.invitation.id);
        const signIn = await t.idp.token({ sub: subject, email: people[name]!.email!, emailVerified: true });
        return t.http.post('/api/v1/portal-invitations/accept').auth(signIn, { type: 'bearer' }).send({ token });
      };
      const abla = (await fx.db.insertInto('users').values({ email: people['Abla']!.email!, displayName: 'Abla', status: 'pending' }).returning('id').executeTakeFirstOrThrow()).id;
      expect((await accept('Abla')).status).toBe(200);
      expect((await fx.db.selectFrom('users').select('status').where('id', '=', abla).executeTakeFirstOrThrow()).status).toBe('active');

      await fx.db.insertInto('users').values({ email: people['Lock']!.email!, displayName: 'Lock', status: 'locked' }).execute();
      expect((await accept('Lock')).status).toBe(403);

      const dede = (await fx.db.insertInto('users').values({ email: people['Dede']!.email!, displayName: 'Dede', status: 'active' }).returning('id').executeTakeFirstOrThrow()).id;
      await fx.linkIdentity(dede, `dede-elsewhere-${randomUUID()}`);
      expect((await accept('Dede')).status).toBe(403);

      const esi = await as('owner').post(`/api/v1/contacts/${people['Esi']!.id}/portal-invitations`, {}).expect(201);
      const esiToken = await invitations.issueToken(company.companyId, esi.body.invitation.id);
      await sql`update lease_parties set portal_access = false where lease_id = ${leaseE}::uuid and contact_id = ${people['Esi']!.id}::uuid`.execute(fx.db);
      const esiSignIn = await t.idp.token({ sub: `portal-esi-${randomUUID()}`, email: people['Esi']!.email!, emailVerified: true });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(esiSignIn, { type: 'bearer' }).send({ token: esiToken })).status).toBe(422);

      expect((await as('owner').post(`/api/v1/contacts/${people['Nana']!.id}/portal-invitations/resend`)).status).toBe(404);
      const archived = await contact('Archived person');
      await fx.db.updateTable('contacts').set({ archivedAt: new Date() }).where('id', '=', archived.id).execute();
      expect((await as('owner').post(`/api/v1/contacts/${archived.id}/portal-invitations`, {})).status).toBe(422);
    });
  });

  describe('access end (P7-D13)', () => {
    it('staff remove access; the membership ends and the portal closes', async () => {
      await as('owner').delete(`/api/v1/contacts/${people['Efua']!.id}/portal-access`).expect(204);
      expect((await as('Efua').get('/api/v1/portal/me')).status).toBe(403);
      expect(await auditActions(people['Efua']!.id)).toContain('portal.access_removed');
      // Access can be given again.
      await onboard('Efua', people['Efua']!.id, people['Efua']!.email!);
      expect((await as('Efua').get('/api/v1/portal/tenant/home').expect(200)).body.leases.map((l: Body) => l.id)).toEqual([leaseB]);
    });

    it('the daily job ends memberships with nothing left to see', async () => {
      expect(await worker.runPortalAccess(company.companyId)).toEqual({ ended: 0 });
      await sql`update lease_parties set portal_access = false where lease_id = ${leaseB}::uuid`.execute(fx.db);
      expect((await as('Efua').get('/api/v1/portal/me').expect(200)).body).toMatchObject({ portals: [], accessEndedOn: null });
      expect(await worker.runPortalAccess(company.companyId)).toEqual({ ended: 1 });
      expect((await as('Efua').get('/api/v1/portal/me')).status).toBe(403);
      expect(await auditActions(people['Efua']!.id)).toContain('portal.access_ended');
      expect(await worker.runPortalAccess(company.companyId)).toEqual({ ended: 0 });
      expect(leaseC).toBeDefined();
    });
  });

  describe('a tenant who becomes a landlord (P7-D12)', () => {
    it('upgrades the one membership to the landlord portal, for the same sign-in only, with a second factor', async () => {
      await property(people['Ama']!.id);
      const invited = await as('owner').post(`/api/v1/contacts/${people['Ama']!.id}/portal-invitations`, { email: 'ama.landlord@portal.test' });
      expect(invited.status, JSON.stringify(invited.body)).toBe(201);
      expect(invited.body.invitation.portal).toBe('landlord');
      const token = await invitations.issueToken(company.companyId, invited.body.invitation.id);
      const stranger = await t.idp.token({ sub: `portal-stranger-${randomUUID()}`, email: 'ama.landlord@portal.test', emailVerified: true });
      expect((await t.http.post('/api/v1/portal-invitations/accept').auth(stranger, { type: 'bearer' }).send({ token })).status).toBe(409);
      const ama = await t.idp.token({ sub: subjects['Ama']!, email: 'ama.landlord@portal.test', emailVerified: true });
      const accepted = await t.http.post('/api/v1/portal-invitations/accept').auth(ama, { type: 'bearer' }).send({ token });
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      expect(accepted.body).toMatchObject({ portal: 'landlord', mfaRequired: true });
      expect((await as('Ama').get('/api/v1/portal/tenant/home')).status).toBe(403);
      tokens['Ama'] = await t.idp.token({ sub: subjects['Ama']!, amr: ['pwd', 'mfa'], authTime: Math.floor(Date.now() / 1000) });
      expect((await as('Ama').get('/api/v1/portal/me').expect(200)).body.portals).toEqual(['tenant', 'landlord']);
    });
  });
});
