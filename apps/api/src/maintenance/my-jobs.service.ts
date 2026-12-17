import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import type { JobDto, JobSummaryDto, MyJobsDto } from './portal-repairs.dto.js';
import { WorkOrdersService } from './work-orders.service.js';

const ACTIVE = ['assigned', 'awaiting_approval', 'in_progress', 'on_hold'];

/**
 * My jobs (Phase 8 readiness §6.3; issue #10; P8-D8, P8-D11; TJ-1, TJ-2): the
 * work orders actively assigned to the signed-in member, by booked visit then
 * SLA due time, and the job with what the visit needs — access details and
 * who to call while it is assigned to them, the address, internal and
 * tenant-audience updates — without costs, quotes or approvals. The work is
 * recorded through the work-order actions (start, hold, resume, work logs,
 * photos, complete), whose assigned scope already limits a technician to
 * their own jobs. Viewing a job that shows the reporter's phone number is
 * audited (W8-R1).
 */
@Injectable()
export class MyJobsService {
  constructor(
    private readonly workOrders: WorkOrdersService,
    private readonly audit: AuditService,
  ) {}

  async list(tx: Tx, ctx: TenantContext): Promise<MyJobsDto> {
    const rows = await jobQuery(tx, ctx)
      .where('r.status', 'in', ACTIVE)
      .orderBy(sql`a.scheduled_start asc nulls last`)
      .orderBy(sql`case when r.first_responded_at is null then r.response_due_at else r.resolution_due_at end asc nulls last`)
      .orderBy('r.reference')
      .limit(200)
      .execute();
    const done = await jobQuery(tx, ctx)
      .where('r.status', '=', 'completed')
      .where(sql<boolean>`(r.completed_at at time zone p.timezone)::date = (now() at time zone p.timezone)::date`)
      .orderBy('r.completedAt', 'desc')
      .limit(50)
      .execute();
    return { jobs: rows.map(toSummary), doneToday: done.map(toSummary) };
  }

  async get(tx: Tx, ctx: TenantContext, id: string): Promise<JobDto> {
    const row = await jobQuery(tx, ctx)
      .leftJoin('addresses as ad', 'ad.id', 'p.addressId')
      .leftJoin('contacts as rc', 'rc.id', 'r.reportedByContactId')
      .leftJoin('companyMemberships as rm', 'rm.id', 'r.reportedByMembershipId')
      .leftJoin('users as ru', 'ru.id', 'rm.userId')
      .select(['ad.formatted', 'rc.displayName as reporterName', 'rc.primaryPhoneE164 as reporterPhone', 'ru.displayName as memberName'])
      .where('r.id', '=', id)
      .where('r.status', 'in', [...ACTIVE, 'completed'])
      .executeTakeFirst();
    if (!row) throw Problems.notFound();
    if (row.reporterPhone) {
      // W8-R1: a reporter's phone number shown to an assignee (a technician, or a supplier's staff with system access) is audited.
      await this.audit.record(tx, ctx, { action: 'maintenance.job_viewed', entityType: 'maintenance_request', entityId: id, metadata: { reporterPhoneShown: true } });
    }
    const record = await this.workOrders.get(tx, ctx, id);
    const updates = (await this.workOrders.updates(tx, ctx, id)).filter((update) => ['internal', 'tenant', 'all_parties'].includes(update.visibility));
    return {
      ...toSummary(row),
      description: record.description,
      accessInstructions: record.accessInstructions,
      tenantAvailability: record.tenantAvailability,
      permissionToEnter: record.permissionToEnter,
      address: row.formatted,
      contactForAccess: row.reporterName ? { name: row.reporterName, phone: row.reporterPhone } : row.memberName ? { name: row.memberName, phone: null } : null,
      updates: updates.map((update) => ({ id: update.id, body: update.body, visibility: update.visibility, author: update.author.name, createdAt: update.createdAt })),
      photosRequired: record.photosRequired,
      canStart: record.canStart,
      canHold: record.canHold,
      canResume: record.canResume,
      canComplete: record.canComplete,
      version: record.version,
    };
  }
}

/** Work orders actively assigned to the member (a technician or any member with an assignment). */
function jobQuery(tx: Tx, ctx: TenantContext) {
  return tx
    .selectFrom('maintenanceAssignments as a')
    .innerJoin('maintenanceRequests as r', 'r.id', 'a.requestId')
    .innerJoin('properties as p', 'p.id', 'r.propertyId')
    .leftJoin('units as u', 'u.id', 'r.unitId')
    .leftJoin('slaPolicies as sp', 'sp.id', 'r.slaPolicyId')
    .select([
      'r.id', 'r.reference', 'r.status', 'r.priorityCode', 'sp.name as priorityName', 'r.categoryCode', 'r.title', 'r.propertyId', 'p.name as propertyName', 'p.timezone',
      'r.unitId', 'u.unitLabel', 'a.scheduledStart', 'a.scheduledEnd', 'r.firstRespondedAt', 'r.responseDueAt', 'r.resolutionDueAt', 'r.completedAt',
    ])
    .where('a.status', '=', 'active')
    .where('a.assigneeMembershipId', '=', ctx.membershipId);
}
type JobRow = Awaited<ReturnType<ReturnType<typeof jobQuery>['execute']>>[number];

function toSummary(row: JobRow): JobSummaryDto {
  const due = row.status === 'completed' ? null : row.firstRespondedAt === null ? row.responseDueAt : row.resolutionDueAt;
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    priorityCode: row.priorityCode,
    priorityName: row.priorityName,
    categoryCode: row.categoryCode,
    title: row.title,
    property: { id: row.propertyId, name: row.propertyName ?? '' },
    unit: row.unitId ? { id: row.unitId, name: row.unitLabel ?? '' } : null,
    timezone: row.timezone,
    visit: row.scheduledStart || row.scheduledEnd ? { start: row.scheduledStart?.toISOString() ?? null, end: row.scheduledEnd?.toISOString() ?? null } : null,
    dueAt: due?.toISOString() ?? null,
    overdue: due !== null && due.getTime() < Date.now(),
  };
}
