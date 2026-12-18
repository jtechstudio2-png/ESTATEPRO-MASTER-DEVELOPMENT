import { type RawBuilder, sql } from 'kysely';

import type { PermissionScope, TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';

/**
 * Record scope for work orders (seeded permissions of migration 0014; P8-W
 * §2, W8-D4):
 *   all       every work order of the company
 *   office    work orders on properties of the member's offices
 *   own       work orders the member reported (agents)
 *   assigned  work orders with an active assignment to the member
 *             (Maintenance Staff, P8-D8)
 * The portal scope "linked" is milestone M5 (portal endpoints, P8-0
 * policies); it matches nothing on the staff endpoints.
 */
export interface WorkOrderAccessRow {
  officeId: string;
  reportedByMembershipId: string | null;
  assigneeIds: readonly string[];
}

export function workOrderWithin(scope: PermissionScope | null | undefined, ctx: TenantContext, row: WorkOrderAccessRow): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'office':
      return ctx.officeIds.includes(row.officeId);
    case 'own':
      return row.reportedByMembershipId === ctx.membershipId;
    case 'assigned':
      return row.assigneeIds.includes(ctx.membershipId);
    default:
      return false;
  }
}

export function canOnWorkOrder(ctx: TenantContext, permission: string, row: WorkOrderAccessRow): boolean {
  return workOrderWithin(ctx.permissions.get(permission)?.scope, ctx, row);
}

/** The same rule in SQL for a query joining the request as `r` and its property as `p`. */
export function workOrderScopeSql(scope: PermissionScope | null | undefined, ctx: TenantContext): RawBuilder<boolean> {
  switch (scope) {
    case 'all':
      return sql<boolean>`true`;
    case 'office':
      return ctx.officeIds.length > 0 ? sql<boolean>`p.office_id = any(${[...ctx.officeIds]}::uuid[])` : sql<boolean>`false`;
    case 'own':
      return sql<boolean>`r.reported_by_membership_id = ${ctx.membershipId}::uuid`;
    case 'assigned':
      return sql<boolean>`exists (select 1 from maintenance_assignments ma
        where ma.company_id = r.company_id and ma.request_id = r.id and ma.status = 'active' and ma.assignee_membership_id = ${ctx.membershipId}::uuid)`;
    default:
      return sql<boolean>`false`;
  }
}

/** Who may see a work order: its property's office, its reporter, its active assignees. */
export async function workOrderAccess(tx: Tx, id: string): Promise<WorkOrderAccessRow | null> {
  const row = await tx
    .selectFrom('maintenanceRequests as r')
    .innerJoin('properties as p', 'p.id', 'r.propertyId')
    .select(['p.officeId', 'r.reportedByMembershipId'])
    .where('r.id', '=', id)
    .executeTakeFirst();
  if (!row) return null;
  const assignees = await tx
    .selectFrom('maintenanceAssignments')
    .select('assigneeMembershipId')
    .where('requestId', '=', id)
    .where('status', '=', 'active')
    .where('assigneeMembershipId', 'is not', null)
    .execute();
  return { officeId: row.officeId, reportedByMembershipId: row.reportedByMembershipId, assigneeIds: assignees.map((a) => a.assigneeMembershipId!) };
}
