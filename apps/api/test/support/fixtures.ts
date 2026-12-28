import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { inject } from 'vitest';

import { createKysely, type Db } from '../../src/database/database.module.js';
import { type ProvisionCompanyInput, ProvisioningService } from '../../src/provisioning/provisioning.service.js';

/**
 * Test data built with the platform role (bypasses RLS) and the real
 * provisioning service. Names are randomised so test files never collide.
 */
export class Fixtures {
  readonly db: Db;
  readonly provisioning: ProvisioningService;
  private staffEmail: string | null = null;

  constructor() {
    this.db = createKysely(inject('databaseUrls').platform, 2, 'estatepro-tests');
    this.provisioning = new ProvisioningService(this.db);
  }

  async close(): Promise<void> {
    await this.db.destroy();
  }

  /** Erases a contact the way the erasure service does (app.erase_contact, migration 0026). */
  async eraseContact(companyId: string, contactId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await sql`select set_config('app.company_id', ${companyId}, true)`.execute(tx);
      await sql`select app.erase_contact(${contactId}::uuid)`.execute(tx);
    });
  }

  /**
   * Records a payee's account as a signed-in member holding bank_details.manage
   * (P90-D10): the database stamps who entered it and leaves it unverified.
   */
  async paymentAccount(companyId: string, userId: string, values: { contactId: string; last4?: string }): Promise<string> {
    return this.db.transaction().execute(async (tx) => {
      await sql`select set_config('app.company_id', ${companyId}, true), set_config('app.user_id', ${userId}, true)`.execute(tx);
      const row = await tx
        .insertInto('contactPaymentAccounts')
        .values({ companyId, contactId: values.contactId, accountType: 'bank', accountName: 'Test', providerName: 'GCB', countryCode: 'GH', currencyCode: 'GHS', accountNumberEncrypted: Buffer.from([1]), last4: values.last4 ?? '1234' })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    });
  }

  /** Locks a financial period as the period-close service on behalf of a member (P90-D8). */
  async lockPeriod(companyId: string, membershipId: string, periodStart: string, periodEnd: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await sql`select set_config('app.service', 'test-period-close', true)`.execute(tx);
      await tx.insertInto('financialPeriods').values({ companyId, periodStart, periodEnd, status: 'locked', lockedBy: membershipId, lockedAt: new Date() }).execute();
    });
  }

  uniqueSuffix(): string {
    return randomUUID().slice(0, 8);
  }

  async platformStaff(role: 'platform_owner' | 'super_admin' | 'support' = 'super_admin'): Promise<string> {
    if (this.staffEmail !== null && role === 'super_admin') return this.staffEmail;
    const email = `staff-${role}-${this.uniqueSuffix()}@estatepro.test`;
    const user = await this.db
      .insertInto('users')
      .values({ email, displayName: `Platform ${role}`, status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.db.insertInto('platformStaff').values({ userId: user.id, role }).execute();
    if (role === 'super_admin') this.staffEmail = email;
    return email;
  }

  async company(overrides: Partial<ProvisionCompanyInput> = {}) {
    const suffix = this.uniqueSuffix();
    const ownerEmail = `owner-${suffix}@company.test`;
    const result = await this.provisioning.provisionCompany({
      staffEmail: await this.platformStaff(),
      legalName: `Test Agency ${suffix} Ltd`,
      slug: `test-agency-${suffix}`,
      countryCode: 'GH',
      dataRegion: 'eu-west',
      status: 'active',
      office: { code: 'HQ', name: 'Head office' },
      owner: { email: ownerEmail, displayName: `Owner ${suffix}` },
      ...overrides,
    });
    return { ...result, ownerEmail };
  }

  async office(companyId: string, code: string, countryCode = 'GH', jurisdictionCode = 'GH') {
    const country = await this.db.selectFrom('countries').selectAll().where('code', '=', countryCode).executeTakeFirstOrThrow();
    return this.db
      .insertInto('offices')
      .values({
        companyId,
        code,
        name: `Office ${code}`,
        countryCode,
        jurisdictionCode,
        currencyCode: country.defaultCurrencyCode,
        localeCode: country.defaultLocaleCode,
        timezone: country.defaultTimezone,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  }

  async member(
    companyId: string,
    options: {
      roleKey: string;
      officeIds?: string[];
      email?: string;
      status?: 'invited' | 'active' | 'suspended' | 'ended';
      mfaRequired?: boolean;
      membershipType?: 'staff' | 'portal';
      userStatus?: 'pending' | 'active' | 'locked' | 'disabled';
    },
  ) {
    const email = options.email ?? `${options.roleKey}-${this.uniqueSuffix()}@company.test`;
    const existing = await this.db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
    const userId =
      existing?.id ??
      (
        await this.db
          .insertInto('users')
          .values({ email, displayName: `${options.roleKey} user`, status: options.userStatus ?? 'active' })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const role = await this.db
      .selectFrom('roles')
      .select('id')
      .where('key', '=', options.roleKey)
      .where('companyId', 'is', null)
      .executeTakeFirstOrThrow();

    let contactId: string | null = null;
    if (options.membershipType === 'portal') {
      const contact = await this.db
        .insertInto('contacts')
        .values({ companyId, contactType: 'person', displayName: `Portal ${options.roleKey}` })
        .returning('id')
        .executeTakeFirstOrThrow();
      contactId = contact.id;
    }

    const membership = await this.db
      .insertInto('companyMemberships')
      .values({
        companyId,
        userId,
        roleId: role.id,
        membershipType: options.membershipType ?? 'staff',
        contactId,
        status: options.status ?? 'active',
        // A landlord portal membership always requires MFA (P7-D12, migration 0040).
        mfaRequired: options.mfaRequired ?? (options.membershipType === 'portal' && options.roleKey === 'landlord'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const officeId of options.officeIds ?? []) {
      await this.db.insertInto('membershipOffices').values({ companyId, membershipId: membership.id, officeId }).execute();
    }
    return { userId, membershipId: membership.id, email };
  }

  /** Links an IdP subject to a user, as happens on first sign-in. */
  async linkIdentity(userId: string, subject: string, provider = 'test-idp'): Promise<void> {
    await this.db.insertInto('externalIdentities').values({ userId, provider, subject }).execute();
  }

  async setCompanyStatus(companyId: string, status: 'trial' | 'active' | 'past_due' | 'read_only' | 'suspended' | 'cancelled') {
    await this.db.updateTable('companies').set({ status }).where('id', '=', companyId).execute();
  }

  /** Inserts a listing directly (listings API arrives in milestone 3). */
  async listing(companyId: string, unitId: string, agentMembershipId: string, officeId: string, status = 'available') {
    return this.db
      .insertInto('listings')
      .values({
        companyId,
        reference: `LST-T-${this.uniqueSuffix()}`,
        unitId,
        listingType: 'sale',
        status,
        currencyCode: 'GHS',
        price: '450000.00',
        agentMembershipId,
        officeId,
        defaultLocaleCode: 'en-GH',
        title: 'Test listing',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  }

  /** A maintenance request on a property with an active assignment (for the "assigned" scope). */
  async assignWorkOrder(companyId: string, propertyId: string, assigneeMembershipId: string, reporterMembershipId: string) {
    const sla = await this.db.selectFrom('slaPolicies').select('id').where('priorityCode', '=', 'routine').where('companyId', 'is', null).executeTakeFirstOrThrow();
    const request = await this.db
      .insertInto('maintenanceRequests')
      .values({
        companyId,
        reference: `WO-T-${this.uniqueSuffix()}`,
        propertyId,
        source: 'staff',
        reportedByMembershipId: reporterMembershipId,
        categoryCode: 'plumbing',
        title: 'Leak',
        description: 'Kitchen tap leaking',
        slaPolicyId: sla.id,
        priorityCode: 'routine',
        responseDueAt: new Date(Date.now() + 86_400_000),
        resolutionDueAt: new Date(Date.now() + 7 * 86_400_000),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Reported, then assigned: the lifecycle the database enforces (P8-0).
    await this.db.updateTable('maintenanceRequests').set({ status: 'assigned' }).where('id', '=', request.id).execute();
    await this.db
      .insertInto('maintenanceAssignments')
      .values({ companyId, requestId: request.id, assigneeMembershipId, status: 'active' })
      .execute();
    return request;
  }

  async setUserStatus(userId: string, status: 'pending' | 'active' | 'locked' | 'disabled') {
    await this.db.updateTable('users').set({ status }).where('id', '=', userId).execute();
  }
}
