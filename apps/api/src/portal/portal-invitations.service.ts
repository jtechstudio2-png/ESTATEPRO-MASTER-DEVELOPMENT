import { createHash, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { IdentityService } from '../auth/identity.service.js';
import type { VerifiedToken } from '../auth/token-verifier.service.js';
import { registerConstraintMessages } from '../common/db-errors.js';
import { Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { contactWithinScope, scopeFor } from '../contacts/contact-access.js';
import { isEmail, normaliseEmail } from '../contacts/identifiers.js';
import { AuthDb, TenantDb, type Tx } from '../database/database.module.js';
import { landlordScope, portalContact, portalLeases } from './portal-access.js';
import type { AcceptedInvitationDto, PortalAccessDto, PortalInvitationDto, PortalInviteBody, PortalMeDto } from './portal.dto.js';

/** Days an invitation stays open (PI-1). */
export const INVITATION_DAYS = 7;
/** Portal memberships one access-end transaction handles (#42 batching). */
export const ACCESS_END_BATCH = 500;

registerConstraintMessages({
  invitations_open_contact_idx: 'This contact has an open invitation already. Resend it instead.',
  company_memberships_portal_contact_idx: 'This person already has portal access with another sign-in.',
});

type Portal = 'tenant' | 'landlord';

interface InvitationRow {
  id: string;
  portal: string | null;
  email: string;
  createdAt: Date;
  expiresAt: Date;
  issuedAt: Date | null;
  acceptedAt: Date | null;
  revokedAt: Date | null;
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/**
 * Portal access (PI-1, PS-1; P7-D12, P7-D13, W7-D4). Staff with
 * portal.invite invite a contact who has something to see: the landlord
 * portal when they own or manage a unit (or are a lease's landlord party),
 * otherwise the tenant portal. The invitation goes to the outbox (delivery
 * with Phase 12); its token is issued at delivery and only its hash is kept.
 * The person accepts by signing in at the identity provider with the invited,
 * verified email address: their user is created or linked, and one portal
 * membership per person and company is opened (a landlord invitation upgrades
 * a tenant membership; landlords always need a second factor). Staff end the
 * access; a daily job ends memberships with nothing left to see.
 */
@Injectable()
export class PortalInvitationsService {
  constructor(
    private readonly audit: AuditService,
    private readonly identity: IdentityService,
    private readonly authDb: AuthDb,
    private readonly tenantDb: TenantDb,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------- PS-1

  async me(tx: Tx, ctx: TenantContext): Promise<PortalMeDto> {
    const contactId = portalContact(ctx);
    const [contact, company, leases, scope, memberships, ended] = await Promise.all([
      tx.selectFrom('contacts').select(['id', 'displayName']).where('id', '=', contactId).executeTakeFirst(),
      tx.selectFrom('companies').select(['id', 'legalName', 'tradingName']).where('id', '=', ctx.companyId).executeTakeFirstOrThrow(),
      portalLeases(tx, contactId),
      landlordScope(tx, contactId),
      this.identity.listMemberships(ctx.userId),
      sql<{ endedOn: string | null }>`select app.portal_access_ended_on(${contactId}::uuid)::text as "endedOn"`.execute(tx),
    ]);
    if (!contact) throw Problems.forbidden();
    const portals: string[] = [];
    if (leases.some((lease) => lease.capacity !== 'landlord')) portals.push('tenant');
    if (ctx.roleKey === 'landlord' && scope.units.size > 0) portals.push('landlord');
    return {
      company: { id: company.id, name: company.tradingName ?? company.legalName },
      companies: memberships.filter((membership) => membership.membershipType === 'portal').map((membership) => ({ id: membership.companyId, name: membership.companyName })),
      contact: { id: contact.id, displayName: contact.displayName },
      portals,
      mfaRequired: ctx.roleKey === 'landlord',
      mfaOffered: true,
      accessEndedOn: portals.length === 0 ? (ended.rows[0]?.endedOn ?? null) : null,
    };
  }

  // ------------------------------------------------------------- PI-1 (staff)

  async access(tx: Tx, ctx: TenantContext, contactId: string, permission: 'contact.view' | 'portal.invite' = 'contact.view'): Promise<PortalAccessDto> {
    await this.staffContact(tx, ctx, contactId, permission);
    const [membership, invitation, leases, scope] = await Promise.all([
      this.liveMembership(tx, contactId, true),
      tx
        .selectFrom('invitations')
        .select(['id', 'portal', 'email', 'createdAt', 'expiresAt', 'issuedAt', 'acceptedAt', 'revokedAt'])
        .where('contactId', '=', contactId)
        .where('portal', 'is not', null)
        // The open invitation (even if expired) before closed ones, then the latest.
        .orderBy(sql`accepted_at is null and revoked_at is null`, 'desc')
        .orderBy('createdAt', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst(),
      portalLeases(tx, contactId),
      landlordScope(tx, contactId),
    ]);
    const leaseRows = leases.length === 0 ? [] : await tx.selectFrom('leases').select(['id', 'reference']).where('id', 'in', leases.map((lease) => lease.leaseId)).orderBy('reference').execute();
    const propertyIds = [...new Set(scope.units.values())];
    const properties = propertyIds.length === 0 ? [] : await tx.selectFrom('properties').select(['id', 'name', 'reference']).where('id', 'in', propertyIds).orderBy('name').execute();
    return {
      contactId,
      membership: membership
        ? {
            id: membership.id,
            status: membership.status,
            portal: membership.roleKey === 'landlord' ? 'landlord' : 'tenant',
            mfaRequired: membership.mfaRequired,
            joinedAt: membership.joinedAt?.toISOString() ?? null,
            endedAt: membership.endedAt?.toISOString() ?? null,
          }
        : null,
      invitation: invitation ? invitationDto(invitation) : null,
      leases: leaseRows.map((row) => ({ id: row.id, reference: row.reference, capacity: leases.find((lease) => lease.leaseId === row.id)!.capacity })),
      landlordProperties: properties.map((property) => ({ id: property.id, name: property.name ?? property.reference })),
      invitablePortal: scope.units.size > 0 ? 'landlord' : leases.length > 0 ? 'tenant' : null,
    };
  }

  async invite(tx: Tx, ctx: TenantContext, contactId: string, body: PortalInviteBody): Promise<PortalAccessDto> {
    const contact = await this.staffContact(tx, ctx, contactId, 'portal.invite');
    if (contact.isAnonymised || contact.mergedIntoContactId !== null || contact.archivedAt !== null) {
      throw Problems.businessRule('This contact is archived, merged or erased and cannot be invited.');
    }
    const email = body.email !== undefined ? normaliseEmail(body.email) : contact.primaryEmail ? normaliseEmail(contact.primaryEmail) : null;
    if (email === null || !isEmail(email)) {
      throw Problems.validation([{ field: 'email', code: 'required', message: 'Add an email address to invite.' }]);
    }
    const portal = await this.portalFor(tx, contactId);
    if (portal === null) throw Problems.businessRule('There is nothing to show this contact yet: they have no current lease with portal access and own or manage no unit.');
    const membership = await this.liveMembership(tx, contactId);
    if (membership && (membership.roleKey === 'landlord' || portal === 'tenant')) {
      throw Problems.conflict('This contact has portal access already.');
    }
    const membershipId = actingMembership(ctx);
    if (membershipId === null) throw Problems.forbidden();

    const open = await tx.selectFrom('invitations').select(['id', 'expiresAt']).where('contactId', '=', contactId).where('acceptedAt', 'is', null).where('revokedAt', 'is', null).forUpdate().executeTakeFirst();
    if (open && open.expiresAt.getTime() > Date.now()) throw Problems.conflict('This contact has an open invitation already. Resend it instead.');
    if (open) {
      // An expired invitation is closed before a new one is sent.
      await tx.updateTable('invitations').set({ revokedAt: sql<Date>`now()`, revokedBy: membershipId }).where('id', '=', open.id).execute();
    }
    const role = await tx.selectFrom('roles').select('id').where('key', '=', portal).where('companyId', 'is', null).executeTakeFirstOrThrow();
    const invitation = await tx
      .insertInto('invitations')
      .values({
        companyId: ctx.companyId,
        email,
        roleId: role.id,
        officeIds: sql<string[]>`'{}'::uuid[]`,
        contactId,
        portal,
        invitedBy: membershipId,
        expiresAt: sql<Date>`now() + make_interval(days => ${INVITATION_DAYS})`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit.record(tx, ctx, { action: 'portal.invitation_created', entityType: 'invitation', entityId: invitation.id, metadata: { contactId, portal } });
    // The event carries the invitation only; delivery issues the token (issueToken) and sends the link.
    await this.audit.emit(tx, ctx, { eventType: 'portal.invitation_created', aggregateType: 'invitation', aggregateId: invitation.id, payload: { invitationId: invitation.id } });
    return this.access(tx, ctx, contactId, 'portal.invite');
  }

  async resend(tx: Tx, ctx: TenantContext, contactId: string): Promise<PortalAccessDto> {
    await this.staffContact(tx, ctx, contactId, 'portal.invite');
    const open = await tx.selectFrom('invitations').select(['id', 'expiresAt']).where('contactId', '=', contactId).where('acceptedAt', 'is', null).where('revokedAt', 'is', null).executeTakeFirst();
    if (!open) throw Problems.notFound('This contact has no open invitation.');
    if (open.expiresAt.getTime() <= Date.now()) throw Problems.businessRule('The invitation has expired. Send a new invitation.');
    await this.audit.record(tx, ctx, { action: 'portal.invitation_resent', entityType: 'invitation', entityId: open.id, metadata: { contactId } });
    await this.audit.emit(tx, ctx, { eventType: 'portal.invitation_resent', aggregateType: 'invitation', aggregateId: open.id, payload: { invitationId: open.id } });
    return this.access(tx, ctx, contactId, 'portal.invite');
  }

  /** Ends the contact's portal membership and revokes open invitations (PI-1 "Remove access"). */
  async removeAccess(tx: Tx, ctx: TenantContext, contactId: string): Promise<void> {
    await this.staffContact(tx, ctx, contactId, 'portal.invite');
    const membershipId = actingMembership(ctx);
    if (membershipId === null) throw Problems.forbidden();
    await accessChange(tx, 'portal.access_remove', 'Portal access removed by staff');
    const ended = await tx
      .updateTable('companyMemberships')
      .set({ status: 'ended', endedAt: sql<Date>`now()` })
      .where('contactId', '=', contactId)
      .where('membershipType', '=', 'portal')
      .where('status', '<>', 'ended')
      .returning('id')
      .execute();
    const revoked = await tx
      .updateTable('invitations')
      .set({ revokedAt: sql<Date>`now()`, revokedBy: membershipId })
      .where('contactId', '=', contactId)
      .where('acceptedAt', 'is', null)
      .where('revokedAt', 'is', null)
      .returning('id')
      .execute();
    if (ended.length === 0 && revoked.length === 0) throw Problems.notFound('This contact has no portal access or open invitation.');
    await this.audit.record(tx, ctx, {
      action: 'portal.access_removed',
      entityType: 'contact',
      entityId: contactId,
      metadata: { membershipIds: ended.map((row) => row.id), invitationIds: revoked.map((row) => row.id) },
    });
  }

  // ------------------------------------------------------------- delivery and acceptance

  /**
   * Issues a new token for an open invitation, at delivery (the outbox
   * consumer of Phase 12; tests call it directly). Only the hash is stored;
   * an earlier token stops working. Returns the token for the link.
   */
  async issueToken(companyId: string, invitationId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const issued = await this.tenantDb.run({ companyId, userId: '' }, (tx) =>
      tx
        .updateTable('invitations')
        .set({ tokenHash: hashToken(token), issuedAt: sql<Date>`now()` })
        .where('id', '=', invitationId)
        .where('acceptedAt', 'is', null)
        .where('revokedAt', 'is', null)
        .where('expiresAt', '>', sql<Date>`now()`)
        .returning('id')
        .executeTakeFirst(),
    );
    if (!issued) throw Problems.businessRule('Only an open invitation is delivered.');
    return token;
  }

  async accept(signIn: VerifiedToken, token: string): Promise<AcceptedInvitationDto> {
    if (signIn.email === null || !signIn.emailVerified) {
      throw Problems.forbidden('Sign in with a verified email address to accept the invitation.');
    }
    const found = await this.authDb.db
      .selectFrom('invitations as i')
      .innerJoin('companies as c', 'c.id', 'i.companyId')
      .select(['i.id', 'i.companyId', 'i.email', 'i.contactId', 'i.portal', 'i.acceptedAt', 'i.revokedAt', 'i.expiresAt', 'c.status as companyStatus', 'c.legalName', 'c.tradingName'])
      .where('i.tokenHash', '=', hashToken(token))
      .executeTakeFirst();
    if (!found || found.portal === null || found.contactId === null) throw Problems.notFound('This invitation link is not valid.');
    if (found.acceptedAt !== null) throw Problems.businessRule('This invitation has been used already. Sign in to the portal.');
    if (found.revokedAt !== null) throw Problems.businessRule('This invitation was withdrawn. Ask the agency for a new one.');
    if (found.expiresAt.getTime() <= Date.now()) throw Problems.businessRule('This invitation has expired. Ask the agency for a new one.');
    if (normaliseEmail(signIn.email) !== normaliseEmail(found.email)) {
      throw Problems.forbidden('This invitation was sent to a different email address. Sign in with that address.');
    }
    if (['suspended', 'cancelled'].includes(found.companyStatus)) throw Problems.companyInactive('This company account is suspended or cancelled.');

    const contactId = found.contactId;
    const contactName = await this.tenantDb.run({ companyId: found.companyId, userId: '' }, async (tx) =>
      (await tx.selectFrom('contacts').select('displayName').where('id', '=', contactId).executeTakeFirst())?.displayName ?? signIn.email!,
    );
    const userId = await this.userFor(signIn, contactName);

    return this.tenantDb.run({ companyId: found.companyId, userId }, async (tx) => {
      const invitation = await tx
        .selectFrom('invitations')
        .select(['id', 'portal', 'invitedBy', 'acceptedAt', 'revokedAt', 'expiresAt', 'tokenHash'])
        .where('id', '=', found.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (invitation.acceptedAt !== null || invitation.revokedAt !== null || invitation.expiresAt.getTime() <= Date.now() || !invitation.tokenHash?.equals(hashToken(token))) {
        throw Problems.conflict('The invitation changed while it was being accepted. Open the latest invitation link.');
      }
      const existing = await tx
        .selectFrom('companyMemberships as m')
        .innerJoin('roles as r', 'r.id', 'm.roleId')
        .select(['m.id', 'm.membershipType', 'm.contactId', 'm.status', 'r.key as roleKey'])
        .where('m.userId', '=', userId)
        .executeTakeFirst();
      if (existing?.membershipType === 'staff') {
        throw Problems.conflict('You already work in this company. Use your staff sign-in.');
      }
      if (existing && existing.status !== 'ended' && existing.contactId !== contactId) {
        throw Problems.conflict('This sign-in already has portal access for another person in this company.');
      }
      const other = await tx
        .selectFrom('companyMemberships')
        .select('id')
        .where('contactId', '=', contactId)
        .where('membershipType', '=', 'portal')
        .where('status', '<>', 'ended')
        .where('userId', '<>', userId)
        .executeTakeFirst();
      if (other) throw Problems.conflict('This person already has portal access with another sign-in.');
      const portal = await this.portalFor(tx, contactId);
      if (portal === null) throw Problems.businessRule('There is nothing to show in the portal any more. Contact the agency.');

      const landlord = invitation.portal === 'landlord' || portal === 'landlord' || (existing?.status !== 'ended' && existing?.roleKey === 'landlord');
      const role = await tx.selectFrom('roles').select('id').where('key', '=', landlord ? 'landlord' : 'tenant').where('companyId', 'is', null).executeTakeFirstOrThrow();
      const values = { roleId: role.id, contactId, status: 'active', mfaRequired: landlord, invitedBy: invitation.invitedBy, joinedAt: sql<Date>`now()`, endedAt: null };
      await accessChange(tx, 'portal.invitation_accept', 'Portal invitation accepted by the invitee');
      const membership = existing
        ? await tx.updateTable('companyMemberships').set(values).where('id', '=', existing.id).returning('id').executeTakeFirstOrThrow()
        : await tx
            .insertInto('companyMemberships')
            .values({ ...values, companyId: found.companyId, userId, membershipType: 'portal' })
            .returning('id')
            .executeTakeFirstOrThrow();
      await tx.updateTable('invitations').set({ acceptedAt: sql<Date>`now()`, membershipId: membership.id }).where('id', '=', invitation.id).execute();

      const ctx: TenantContext = {
        companyId: found.companyId,
        userId,
        membershipId: membership.id,
        membershipType: 'portal',
        roleKey: landlord ? 'landlord' : 'tenant',
        contactId,
        officeIds: [],
        permissions: new Map(),
        requestId: `invitation:${invitation.id}`,
        ipAddress: null,
        userAgent: null,
      };
      await this.audit.record(tx, ctx, { action: 'portal.invitation_accepted', entityType: 'invitation', entityId: invitation.id, metadata: { contactId, membershipId: membership.id, portal: landlord ? 'landlord' : 'tenant' } });
      return { companyId: found.companyId, companyName: found.tradingName ?? found.legalName, membershipId: membership.id, portal: landlord ? 'landlord' : 'tenant', mfaRequired: landlord };
    });
  }

  // ------------------------------------------------------------- helpers

  /** The portal an invitation opens now: landlord when the contact owns or manages a unit (or is a landlord party), else tenant; null when nothing is visible. */
  private async portalFor(tx: Tx, contactId: string): Promise<Portal | null> {
    const [leases, scope] = await Promise.all([portalLeases(tx, contactId), landlordScope(tx, contactId)]);
    if (scope.units.size > 0) return 'landlord';
    return leases.length > 0 ? 'tenant' : null;
  }

  private async liveMembership(tx: Tx, contactId: string, includeEnded = false) {
    let query = tx
      .selectFrom('companyMemberships as m')
      .innerJoin('roles as r', 'r.id', 'm.roleId')
      .select(['m.id', 'm.status', 'm.mfaRequired', 'm.joinedAt', 'm.endedAt', 'r.key as roleKey'])
      .where('m.contactId', '=', contactId)
      .where('m.membershipType', '=', 'portal');
    if (!includeEnded) query = query.where('m.status', '<>', 'ended');
    return query.orderBy(sql`m.status = 'ended'`).orderBy('m.updatedAt', 'desc').executeTakeFirst();
  }

  /**
   * The contact, within the member's scope for the permission (W7-D4:
   * portal.invite is all for owners and admins, office for property
   * managers). Office scope covers the contact's office and the offices of
   * the properties the portal would show them.
   */
  private async staffContact(tx: Tx, ctx: TenantContext, contactId: string, permission: string) {
    const contact = await tx
      .selectFrom('contacts')
      .select(['id', 'officeId', 'ownerMembershipId', 'primaryEmail', 'isAnonymised', 'mergedIntoContactId', 'archivedAt'])
      .where('id', '=', contactId)
      .executeTakeFirst();
    const scope = scopeFor(ctx, permission);
    if (!contact || scope === null) throw Problems.notFound();
    if (contactWithinScope(scope, ctx, contact)) return contact;
    if (scope === 'office' && ctx.officeIds.length > 0) {
      const [leases, landlord] = await Promise.all([portalLeases(tx, contactId), landlordScope(tx, contactId)]);
      const propertyIds = [...new Set([...leases.map((lease) => lease.propertyId), ...landlord.units.values()])];
      if (propertyIds.length > 0) {
        const inOffice = await tx.selectFrom('properties').select('id').where('id', 'in', propertyIds).where('officeId', 'in', [...ctx.officeIds]).executeTakeFirst();
        if (inOffice) return contact;
      }
    }
    throw Problems.notFound();
  }

  /** The EstatePro user for the sign-in: linked by subject, else the user with the email (linked now), else a new user. */
  private async userFor(signIn: VerifiedToken, displayName: string): Promise<string> {
    const provider = this.config.OIDC_PROVIDER;
    const email = normaliseEmail(signIn.email!);
    return this.authDb.db.transaction().execute(async (tx) => {
      const linked = await tx
        .selectFrom('externalIdentities as ei')
        .innerJoin('users as u', 'u.id', 'ei.userId')
        .select(['u.id', 'u.status'])
        .where('ei.provider', '=', provider)
        .where('ei.subject', '=', signIn.subject)
        .executeTakeFirst();
      if (linked) return usable(linked);
      let user = await tx.selectFrom('users').select(['id', 'status']).where('email', '=', email).forUpdate().executeTakeFirst();
      if (user) {
        const other = await tx.selectFrom('externalIdentities').select('subject').where('userId', '=', user.id).where('provider', '=', provider).executeTakeFirst();
        if (other) throw Problems.forbidden('This EstatePro account is linked to a different sign-in. Contact support.');
        if (user.status === 'pending') {
          await tx.updateTable('users').set({ status: 'active', emailVerifiedAt: new Date() }).where('id', '=', user.id).execute();
          user = { ...user, status: 'active' };
        }
      } else {
        user = await tx
          .insertInto('users')
          .values({ email, displayName, status: 'active', emailVerifiedAt: new Date() })
          .returning(['id', 'status'])
          .executeTakeFirstOrThrow();
      }
      await tx
        .insertInto('externalIdentities')
        .values({ userId: user.id, provider, subject: signIn.subject })
        .onConflict((oc) => oc.columns(['provider', 'subject']).doNothing())
        .execute();
      return usable(user);
    });
  }
}

function usable(user: { id: string; status: string }): string {
  if (user.status === 'locked' || user.status === 'disabled') {
    throw Problems.forbidden('This EstatePro account is disabled. Contact the agency.');
  }
  return user.id;
}

function invitationDto(row: InvitationRow): PortalInvitationDto {
  const state = row.acceptedAt ? 'accepted' : row.revokedAt ? 'revoked' : row.expiresAt.getTime() <= Date.now() ? 'expired' : 'open';
  return {
    id: row.id,
    portal: row.portal ?? 'tenant',
    email: row.email,
    state,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    issuedAt: row.issuedAt?.toISOString() ?? null,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/**
 * One batch of the daily portal-access job (P7-D13): portal memberships whose
 * contact has nothing left to see (every lease ended over 12 months ago, no
 * current ownership or agreement) are ended and audited.
 */
export async function portalAccessEndBatch(tx: Tx, ctx: TenantContext, audit: AuditService, limit = ACCESS_END_BATCH): Promise<number> {
  // The database audits each ended membership under this service (P90-R11).
  await sql`select set_config('app.service', 'portal-access-job', true)`.execute(tx);
  await accessChange(tx, 'portal.access_end', 'Nothing left to see in the portal (P7-D13)');
  const { rows } = await sql<{ id: string; contactId: string }>`
    update company_memberships m set status = 'ended', ended_at = now()
     where m.id in (select x.id from company_memberships x
                     where x.company_id = ${ctx.companyId}::uuid and x.membership_type = 'portal' and x.status <> 'ended'
                       and not exists (select 1 from app.portal_leases(x.contact_id))
                       and not exists (select 1 from app.portal_landlord_units(x.contact_id))
                     order by x.id
                     limit ${limit})
    returning m.id, m.contact_id as "contactId"`.execute(tx);
  if (rows.length > 0) {
    await audit.recordMany(
      tx,
      ctx,
      rows.map((row) => ({ action: 'portal.access_ended', entityType: 'contact', entityId: row.contactId, metadata: { membershipId: row.id, reason: 'nothing_visible' } })),
    );
  }
  return rows.length;
}

/** Names the operation and reason that the database records with a membership change (P90-R11). */
async function accessChange(tx: Tx, operation: string, reason: string): Promise<void> {
  await sql`select set_config('app.source_operation', ${operation}, true), set_config('app.access_reason', ${reason}, true)`.execute(tx);
}
