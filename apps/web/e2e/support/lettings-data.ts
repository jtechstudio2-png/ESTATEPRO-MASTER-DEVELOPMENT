import { createHash, randomBytes, randomUUID } from 'node:crypto';

import pg from 'pg';

import { accessToken } from './sales-data';
import type { E2eState } from './state';

/**
 * Lettings and portal data for the Phase 7 L6 specs, created through the API
 * when those specs start (as the sales data is), so the shared seed stays as
 * it was. The spec using it runs after every spec that counts Accra records.
 *
 * Accra: a client bank account with payment instructions, a villa owned by a
 * landlord with an email address, a draft management agreement, an active
 * lease started three months ago (its rent posted at activation) with a
 * tenant and a guarantor, one payment applied to the first month, and a
 * move-in inspection tomorrow. The tenant and the landlord are invited to the
 * portal; delivery (Phase 12) is stood in for by writing the token hash the
 * outbox delivery would write, as the API tests do with issueToken.
 */
export interface LettingsData {
  property: { id: string; unitId: string };
  agreement: { id: string; reference: string };
  lease: { id: string; reference: string };
  payment: { id: string; reference: string };
  inspection: { id: string; reference: string };
  tenant: { id: string; name: string; email: string; token: string };
  landlord: { id: string; name: string; email: string; token: string };
}

const isoDate = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

export async function createLettingsData(state: E2eState): Promise<LettingsData> {
  const token = await accessToken(state.idpUrl, state.users.owner.email);
  const companyId = state.companies.accra.id;
  const call = async <T>(method: string, path: string, body?: unknown, version?: number): Promise<T> => {
    const response = await fetch(`${state.apiUrl}/api/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'x-company-id': companyId,
        'content-type': 'application/json',
        ...(method === 'POST' && path === 'payments' ? { 'idempotency-key': randomUUID() } : {}),
        ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  };
  const leaseAction = async (id: string, action: string, body: object = {}) => {
    const current = await call<{ version: number }>('GET', `leases/${id}`);
    await call('POST', `leases/${id}/${action}`, body, current.version);
  };

  const db = new pg.Client({ connectionString: state.adminDatabaseUrl });
  await db.connect();
  try {
    const suffix = randomUUID().slice(0, 6);
    const account = await db.query<{ id: string }>(
      `INSERT INTO bank_accounts (company_id, name, account_purpose, country_code, currency_code) VALUES ($1, 'Client account', 'client_money', 'GH', 'GHS') RETURNING id`,
      [companyId],
    );
    const bankAccountId = account.rows[0]!.id;
    await call('PUT', 'settings/lettings', {
      chargeLeadDays: 14,
      requireSignedLease: false,
      paymentInstructions: [{ bankAccountId, text: 'GCB Bank, Osu branch\nAccount 1234567890\nUse your lease reference.' }],
    });

    const contact = (displayName: string, email: string, relationship: string) =>
      call<{ id: string }>('POST', 'contacts', {
        contactType: 'person',
        displayName,
        primaryEmail: email,
        primaryPhone: `+233 24 ${String(Math.floor(1_000_000 + Math.random() * 8_999_999)).replace(/(\d{3})(\d{4})/, '$1 $2')}`,
        officeId: state.companies.accra.officeId,
        relationships: [relationship],
        confirmNotDuplicate: true,
      });
    const tenantEmail = `yaw.${suffix}@tenant.test`;
    const landlordEmail = `akosua.${suffix}@landlord.test`;
    const tenant = await contact('Yaw Adjei', tenantEmail, 'tenant');
    const guarantor = await contact('Efua Adjei', `efua.${suffix}@guarantor.test`, 'guarantor');
    const landlord = await contact('Akosua Boateng', landlordEmail, 'landlord');

    const types = await call<{ data: Array<{ id: string; code: string }> }>('GET', 'property-types?limit=200');
    const villa = await call<{ id: string }>('POST', 'properties', {
      name: 'Cantonments Villa',
      propertyTypeId: types.data.find((type) => type.code === 'villa')!.id,
      officeId: state.companies.accra.officeId,
      createWholePropertyUnit: true,
      address: { countryCode: 'GH', addressLine1: '4 Switchback Road', dependentLocality: 'Cantonments', locality: 'Accra', adminArea1: 'Greater Accra' },
    });
    const unit = await db.query<{ id: string }>('SELECT id FROM units WHERE property_id = $1 LIMIT 1', [villa.id]);
    const unitId = unit.rows[0]!.id;
    await call('POST', `properties/${villa.id}/ownerships`, { ownerContactId: landlord.id, effectiveFrom: isoDate(-400) });

    const agreement = await call<{ id: string; reference: string }>('POST', 'management-agreements', {
      landlordContactId: landlord.id,
      propertyId: villa.id,
      serviceLevel: 'fully_managed',
      currencyCode: 'GHS',
      feeBasis: 'percent_of_rent_collected',
      feePercent: 10,
      payoutFrequency: 'monthly',
      payoutDay: 5,
      startDate: isoDate(-120),
      noticePeriodDays: 60,
    });

    const lease = await call<{ id: string; reference: string }>('POST', 'leases', {
      unitId,
      leaseType: 'fixed_term',
      startDate: isoDate(-90),
      endDate: isoDate(275),
      rent: { amount: '4500.00', currency: 'GHS' },
      rentFrequency: 'monthly',
      rentDueDay: 1,
      deposit: { amount: '9000.00', currency: 'GHS' },
      noticePeriodDays: 60,
      parties: [
        { contactId: tenant.id, partyRole: 'tenant', isPrimary: true },
        { contactId: guarantor.id, partyRole: 'guarantor' },
      ],
    });
    await leaseAction(lease.id, 'send-for-signature');
    await leaseAction(lease.id, 'activate', { signedOn: isoDate(-95) });

    const charge = await db.query<{ id: string }>(`SELECT id FROM rent_charges WHERE lease_id = $1 AND status = 'posted' AND charge_type = 'rent' AND total_amount = 4500 ORDER BY due_date LIMIT 1`, [lease.id]);
    const payment = await call<{ id: string; reference: string }>('POST', 'payments', {
      payerContactId: tenant.id,
      leaseId: lease.id,
      bankAccountId,
      methodCode: 'mobile_money',
      amount: { amount: '4500.00', currency: 'GHS' },
      receivedOn: isoDate(-2),
    });
    await call('POST', `payments/${payment.id}/allocations`, { allocatedOn: isoDate(0), lines: [{ rentChargeId: charge.rows[0]!.id, amount: { amount: '4500.00', currency: 'GHS' } }] });

    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setUTCHours(10, 0, 0, 0);
    const inspection = await call<{ id: string; reference: string }>('POST', 'inspections', {
      propertyId: villa.id,
      unitId,
      leaseId: lease.id,
      inspectionType: 'periodic',
      scheduledAt: tomorrow.toISOString(),
    });

    const invite = async (contactId: string): Promise<string> => {
      const access = await call<{ invitation: { id: string } }>('POST', `contacts/${contactId}/portal-invitations`, {});
      const value = randomBytes(32).toString('base64url');
      await db.query('UPDATE invitations SET token_hash = $1, issued_at = now() WHERE id = $2', [createHash('sha256').update(value, 'utf8').digest(), access.invitation.id]);
      return value;
    };

    return {
      property: { id: villa.id, unitId },
      agreement,
      lease,
      payment,
      inspection,
      tenant: { id: tenant.id, name: 'Yaw Adjei', email: tenantEmail, token: await invite(tenant.id) },
      landlord: { id: landlord.id, name: 'Akosua Boateng', email: landlordEmail, token: await invite(landlord.id) },
    };
  } finally {
    await db.end();
  }
}

/**
 * Sets a staff user's interface locale (null: the company's), so a spec can
 * read the Accra lettings records right to left. Callers restore it.
 */
export async function setUserLocale(state: E2eState, email: string, locale: string | null): Promise<void> {
  const db = new pg.Client({ connectionString: state.adminDatabaseUrl });
  await db.connect();
  try {
    await db.query('UPDATE users SET locale_code = $1 WHERE lower(email) = lower($2)', [locale, email]);
  } finally {
    await db.end();
  }
}

/** A staff user's interface locale as stored (null: the company's). */
export async function userLocale(state: E2eState, email: string): Promise<string | null> {
  const db = new pg.Client({ connectionString: state.adminDatabaseUrl });
  await db.connect();
  try {
    const result = await db.query<{ locale: string | null }>('SELECT locale_code AS locale FROM users WHERE lower(email) = lower($1)', [email]);
    return result.rows[0]?.locale ?? null;
  } finally {
    await db.end();
  }
}
