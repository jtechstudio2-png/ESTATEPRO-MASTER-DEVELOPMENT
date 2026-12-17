import { randomUUID } from 'node:crypto';

import pg from 'pg';

import { createLettingsData, type LettingsData } from './lettings-data';
import { accessToken } from './sales-data';
import type { E2eState } from './state';

/**
 * Maintenance data for the Phase 8 M6 spec, created through the API when the
 * spec starts (as the lettings data is). On top of the lettings data (a villa
 * let to a tenant, its landlord, both invited to the portal), the villa's
 * management agreement is active with an expense limit of GHS 500 (activation
 * needs a signed document, so it is set as the agreement screens would leave
 * it), and the villa has:
 *   - a problem the tenant reported by phone, not yet triaged;
 *   - an urgent job assigned to the technician, booked for tomorrow and
 *     started, with an update for the tenant and time recorded;
 *   - a job whose accepted quote (GHS 2,400) waits for the landlord;
 *   - a monthly planned service.
 */
export interface MaintenanceData {
  lettings: LettingsData;
  supplier: { id: string; name: string };
  untriaged: { id: string; reference: string };
  started: { id: string; reference: string };
  awaiting: { id: string; reference: string };
  schedule: { id: string };
}

export async function createMaintenanceData(state: E2eState): Promise<MaintenanceData> {
  const lettings = await createLettingsData(state);
  const token = await accessToken(state.idpUrl, state.users.owner.email);
  const companyId = state.companies.accra.id;
  const call = async <T>(method: string, path: string, body?: unknown, version?: number): Promise<T> => {
    const response = await fetch(`${state.apiUrl}/api/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'x-company-id': companyId,
        'content-type': 'application/json',
        ...(version === undefined ? {} : { 'if-match': `"${version}"` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  };
  const step = async (id: string, action: string, body: object = {}) => {
    const current = await call<{ version: number }>('GET', `work-orders/${id}`);
    return call<{ id: string; reference: string; version: number }>('POST', `work-orders/${id}/${action}`, body, current.version);
  };

  const db = new pg.Client({ connectionString: state.adminDatabaseUrl });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('SET LOCAL session_replication_role = replica');
    await db.query(`UPDATE management_agreements SET status = 'active', expense_approval_limit = 500 WHERE id = $1`, [lettings.agreement.id]);
    await db.query('COMMIT');
    const tech = await db.query<{ id: string }>(
      `SELECT m.id FROM company_memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = $1 AND lower(u.email) = lower($2)`,
      [companyId, state.users.tech.email],
    );
    const techId = tech.rows[0]!.id;

    const supplierName = `CoolAir ${randomUUID().slice(0, 4)}`;
    const supplier = await call<{ id: string }>('POST', 'contacts', {
      contactType: 'organisation',
      displayName: supplierName,
      organisationName: supplierName,
      primaryPhone: '+233 24 555 0101',
      officeId: state.companies.accra.officeId,
      relationships: ['supplier'],
      confirmNotDuplicate: true,
    });

    const place = { propertyId: lettings.property.id, unitId: lettings.property.unitId };
    const untriaged = await call<{ id: string; reference: string }>('POST', 'work-orders', {
      ...place,
      reportedBy: { kind: 'tenant' },
      source: 'phone',
      categoryCode: 'plumbing',
      title: 'Kitchen tap leaking',
      description: 'The kitchen tap drips all night.',
      accessInstructions: 'Key with the caretaker',
      tenantAvailability: 'Weekday mornings',
      permissionToEnter: true,
    });

    const started = await call<{ id: string; reference: string }>('POST', 'work-orders', {
      ...place,
      reportedBy: { kind: 'tenant' },
      source: 'phone',
      categoryCode: 'electrical',
      title: 'Socket sparks',
      description: 'The socket by the fridge sparks.',
      permissionToEnter: false,
    });
    await step(started.id, 'triage', { priorityCode: 'urgent' });
    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setUTCHours(10, 0, 0, 0);
    await step(started.id, 'assignments', { membershipId: techId, scheduledStart: tomorrow.toISOString(), scheduledEnd: new Date(tomorrow.getTime() + 2 * 3_600_000).toISOString() });
    await step(started.id, 'start');
    await call('POST', `work-orders/${started.id}/updates`, { body: 'An electrician will call before the visit.', visibility: 'tenant' });
    await call('POST', `work-orders/${started.id}/work-logs`, { labourMinutes: 30 });

    const awaiting = await call<{ id: string; reference: string }>('POST', 'work-orders', {
      ...place,
      reportedBy: { kind: 'me' },
      source: 'inspection',
      categoryCode: 'air_conditioning',
      title: 'Air conditioner not cooling',
      description: 'The living room unit blows warm air.',
    });
    await step(awaiting.id, 'triage', { priorityCode: 'routine' });
    await step(awaiting.id, 'assignments', { membershipId: techId });
    const quotes = await call<Array<{ id: string }>>('POST', `work-orders/${awaiting.id}/quotes`, { supplierContactId: supplier.id, amount: { amount: '2400.00', currency: 'GHS' } });
    await call('POST', `work-orders/${awaiting.id}/quotes/${quotes[0]!.id}/accept`, {});
    await step(awaiting.id, 'approval-requests');

    const startsOn = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    const schedule = await call<{ id: string }>('POST', 'planned-maintenance', {
      ...place,
      title: 'Air conditioner service',
      categoryCode: 'air_conditioning',
      frequency: 'monthly',
      interval: 3,
      startsOn,
      leadTimeDays: 14,
      priorityCode: 'planned',
    });

    return { lettings, supplier: { id: supplier.id, name: supplierName }, untriaged, started, awaiting, schedule };
  } finally {
    await db.end();
  }
}
