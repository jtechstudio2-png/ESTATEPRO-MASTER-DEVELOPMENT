import { sql } from 'kysely';

import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';

/** Lease statuses during which a lease runs (not yet ended). */
export const RUNNING = ['active', 'periodic', 'notice_given'] as const;

export type Capacity = 'tenant' | 'guarantor' | 'landlord';

export interface PortalLease {
  leaseId: string;
  unitId: string;
  propertyId: string;
  capacity: Capacity;
}

/**
 * The portal contact of a request (P7-D13). Portal endpoints are open to
 * portal memberships only; staff use the staff screens (and the PI-1 panel to
 * see what a contact sees).
 */
export function portalContact(ctx: TenantContext): string {
  if (ctx.membershipType !== 'portal' || ctx.contactId === null) {
    throw Problems.forbidden('This area is for tenant and landlord portal accounts.');
  }
  return ctx.contactId;
}

/** The landlord portal is for landlord memberships (P7-D12: they sign in with a second factor). */
export function landlordContact(ctx: TenantContext): string {
  const contactId = portalContact(ctx);
  if (ctx.roleKey !== 'landlord') throw Problems.forbidden('The landlord portal is for landlords.');
  return contactId;
}

/**
 * Leases the contact may see and in which capacity (migration 0040,
 * app.portal_leases): the same rule the row-level security applies. Callable
 * from a staff context too (PI-1), for a contact of the company.
 */
export async function portalLeases(tx: Tx, contactId: string): Promise<PortalLease[]> {
  const { rows } = await sql<PortalLease>`
    select lease_id as "leaseId", unit_id as "unitId", property_id as "propertyId", capacity
      from app.portal_leases(${contactId}::uuid)`.execute(tx);
  return rows;
}

/** Units the contact owns or manages today, with their property (migration 0040, app.portal_landlord_units). */
export async function landlordUnits(tx: Tx, contactId: string): Promise<Array<{ unitId: string; propertyId: string }>> {
  const { rows } = await sql<{ unitId: string; propertyId: string }>`
    select unit_id as "unitId", property_id as "propertyId" from app.portal_landlord_units(${contactId}::uuid)`.execute(tx);
  return rows;
}

/** Units and properties the landlord portal shows: owned or managed units, and units of leases where the contact is the landlord party. */
export async function landlordScope(tx: Tx, contactId: string): Promise<{ leases: PortalLease[]; units: Map<string, string> }> {
  const [leases, units] = await Promise.all([portalLeases(tx, contactId), landlordUnits(tx, contactId)]);
  const landlordLeases = leases.filter((lease) => lease.capacity === 'landlord');
  const unitProperty = new Map<string, string>(units.map((unit) => [unit.unitId, unit.propertyId]));
  for (const lease of landlordLeases) unitProperty.set(lease.unitId, lease.propertyId);
  return { leases: landlordLeases, units: unitProperty };
}
