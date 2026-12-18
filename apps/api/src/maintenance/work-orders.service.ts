import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { keysetCondition, type Page, type ParsedListQuery, sortValueSql, toPage } from '../common/list-query.js';
import { type FieldError, Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { nextReference } from '../properties/properties.service.js';
import { propertyCovered } from '../properties/property-access.js';
import { UnitsService } from '../properties/units.service.js';
import { checkPicklistCode } from '../reference/picklists.js';
import { approvalState, assignmentRows } from './work-order-dispatch.service.js';
import { workLoggedTotal } from './work-order-execution.service.js';
import { toMoney } from '../common/money.js';
import { canOnInspection, inspectionAccess } from '../lettings/lettings-access.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { canOnWorkOrder, type WorkOrderAccessRow, workOrderAccess, workOrderScopeSql } from './maintenance-access.js';
import { effectivePolicies, emergencyCategories, officeHours, photoRequiredCategories } from './maintenance-settings.service.js';
import {
  type CancelWorkOrderBody,
  OPEN_STATUSES,
  type PostWorkOrderUpdateBody,
  type ReportWorkOrderBody,
  type TriageWorkOrderBody,
  type WorkOrderDto,
  type WorkOrderHistoryDto,
  type WorkOrderSummaryDto,
  type WorkOrderUpdateDto,
} from './work-orders.dto.js';

export type WorkOrderSortField = 'due' | 'reportedAt';

const LIVE_LEASE = ['active', 'periodic', 'notice_given'];
const OPEN: readonly string[] = OPEN_STATUSES;
/** The running clock: response until the first response, then resolution; untriaged requests by report time. */
const DUE_SQL = sql`coalesce(case when r.first_responded_at is null then r.response_due_at else r.resolution_due_at end, r.reported_at)`;

/**
 * Work orders, M1 (Phase 8 readiness §5.1, §5.2; MNT-01 to MNT-03; P8-D5,
 * P8-D6, P8-D14, P8-D15; wireframes MR-1 to MR-4, MR-8; W8-D1, W8-D4).
 * Staff report a problem from any channel; it is Reported without a priority.
 * Triage sets the priority and computes both SLA due times from the policy in
 * force (on the clock, or within the office's working hours in the property's
 * time zone, skipping company closures) and stores them, so a later change of
 * policy does not move the job; a later change of priority counts from the
 * first triage. A request is cancelled with a reason (or as a duplicate of
 * another). Updates go to an audience; the first update a tenant sees is the
 * first response. The database enforces the life cycle and the history
 * (migrations 0042, 0043); this service checks first to answer with field
 * codes, and adds scope, audit and outbox events. Assignment, quotes and
 * completion are M2 and M3; portal reports are M5.
 */
@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly audit: AuditService,
    private readonly units: UnitsService,
  ) {}

  // ----------------------------------------------------------------- reading

  async list(tx: Tx, ctx: TenantContext, query: ParsedListQuery<WorkOrderSortField>): Promise<Page<WorkOrderSummaryDto>> {
    const column = query.sort.field === 'due' ? DUE_SQL : sql`r.reported_at`;
    let qb = this.filtered(tx, ctx, query.filters, query.q).select(sortValueSql(column, 'timestamp').as('cursorValue'));
    if (query.cursor) qb = qb.where(keysetCondition(column, 'r.id', query.sort, query.cursor));
    const rows = await qb.orderBy(column, query.sort.direction).orderBy('r.id', query.sort.direction).limit(query.limit + 1).execute();
    const assignees = await assigneeNames(tx, rows.map((row) => row.id));
    return toPage(rows, query.limit, (row) => row.cursorValue, (row) => row.id, (row) => toSummary(row, assignees.get(row.id) ?? null));
  }

  /** How many work orders the list shows for these filters (the dashboard's figures, M7: each equals its list). */
  async count(tx: Tx, ctx: TenantContext, filters: ParsedListQuery<WorkOrderSortField>['filters']): Promise<number> {
    const row = await this.filtered(tx, ctx, filters, null)
      .clearSelect()
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }

  /** The list's rows in the member's scope with its filters and search applied (no order, no paging). */
  private filtered(tx: Tx, ctx: TenantContext, f: ParsedListQuery<WorkOrderSortField>['filters'], q: string | null | undefined) {
    let qb = summaryQuery(tx).where(workOrderScopeSql(ctx.permissions.get('maintenance.view')?.scope, ctx));
    for (const [filter, col] of [
      ['status', 'r.status'],
      ['priority', 'r.priorityCode'],
      ['categoryCode', 'r.categoryCode'],
      ['propertyId', 'r.propertyId'],
      ['unitId', 'r.unitId'],
      ['leaseId', 'r.leaseId'],
      ['officeId', 'p.officeId'],
    ] as const) {
      const values = f[filter];
      if (Array.isArray(values)) qb = qb.where(col, 'in', values);
    }
    // M4: work orders whose response or resolution was recorded as breached (P8-D5).
    if (f['breached'] === true || f['breached'] === 'true') qb = qb.where((eb) => eb.or([eb('r.responseBreachedAt', 'is not', null), eb('r.resolutionBreachedAt', 'is not', null)]));
    if (f['breached'] === false || f['breached'] === 'false') qb = qb.where('r.responseBreachedAt', 'is', null).where('r.resolutionBreachedAt', 'is', null);
    if (f['open'] === true || f['open'] === 'true') qb = qb.where('r.status', 'in', [...OPEN]);
    if (f['open'] === false || f['open'] === 'false') qb = qb.where('r.status', 'in', ['closed', 'cancelled']);
    const queues = f['queue'];
    if (Array.isArray(queues) && queues.length > 0) {
      qb = qb.where((eb) =>
        eb.or(
          queues.map((queue) => {
            switch (queue) {
              case 'untriaged':
                return eb.and([eb('r.status', '=', 'reported'), eb('r.slaPolicyId', 'is', null)]);
              case 'unassigned':
                return eb.and([
                  eb('r.status', 'in', ['reported', 'assigned']),
                  eb.not(eb.exists(eb.selectFrom('maintenanceAssignments as ma').select('ma.id').whereRef('ma.requestId', '=', 'r.id').where('ma.status', '=', 'active'))),
                ]);
              case 'breaching':
                return eb.and([eb('r.status', 'in', ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold']), eb(sql`case when r.first_responded_at is null then r.response_due_at else r.resolution_due_at end`, '<', sql`now()`)]);
              case 'at_risk':
                // MD-1 SLA risk (Phase 3 06 §7): breached, or a quarter or less of the target left (counted from triage).
                return eb.and([
                  eb('r.status', 'in', ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold']),
                  eb('r.triagedAt', 'is not', null),
                  eb(sql`case when r.first_responded_at is null then r.response_due_at else r.resolution_due_at end`, '<=', sql`now() + (case when r.first_responded_at is null then r.response_due_at else r.resolution_due_at end - r.triaged_at) * 0.25`),
                ]);
              case 'awaiting_approval':
                return eb('r.status', '=', 'awaiting_approval');
              case 'on_hold':
                return eb('r.status', '=', 'on_hold');
              default:
                return eb('r.status', '=', 'completed');
            }
          }),
        ),
      );
    }
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      qb = qb.where((eb) => eb.or([eb('r.reference', 'ilike', like), eb('r.title', 'ilike', like)]));
    }
    return qb;
  }

  async get(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderDto> {
    const access = await this.view(tx, ctx, id);
    const row = await summaryQuery(tx)
      .leftJoin('slaPolicies as s', 's.id', 'r.slaPolicyId')
      .leftJoin('contacts as rc', 'rc.id', 'r.reportedByContactId')
      .leftJoin('companyMemberships as rm', 'rm.id', 'r.reportedByMembershipId')
      .leftJoin('users as ru', 'ru.id', 'rm.userId')
      .leftJoin('companyMemberships as tm', 'tm.id', 'r.triagedBy')
      .leftJoin('users as tu', 'tu.id', 'tm.userId')
      .leftJoin('maintenanceRequests as dup', 'dup.id', 'r.duplicateOfId')
      .select([
        'r.description',
        'r.accessInstructions',
        'r.tenantAvailability',
        'r.permissionToEnter',
        'r.reportedByContactId',
        'rc.displayName as reporterContactName',
        'r.reportedByMembershipId',
        'ru.displayName as reporterMemberName',
        'r.triagedAt',
        'r.triagedBy',
        'tu.displayName as triagedByName',
        'r.responseDueAt',
        'r.resolutionDueAt',
        's.businessHoursOnly',
        'r.onHoldReason',
        'r.cancelledReason',
        'r.duplicateOfId',
        'dup.reference as duplicateReference',
        'r.completedAt',
        'r.closedAt',
        'r.approvalStatus',
        'r.version',
      ])
      .where('r.id', '=', id)
      .executeTakeFirstOrThrow();
    const assignee = (await assigneeNames(tx, [id])).get(id) ?? null;
    const duplicates = await tx
      .selectFrom('maintenanceRequests as r')
      .innerJoin('properties as p', 'p.id', 'r.propertyId')
      .select(['r.id', 'r.reference'])
      .where('r.id', '<>', id)
      .where('r.propertyId', '=', row.propertyId)
      .where((eb) => (row.unitId ? eb('r.unitId', '=', row.unitId) : eb('r.unitId', 'is', null)))
      .where('r.categoryCode', '=', row.categoryCode)
      .where('r.status', 'in', [...OPEN])
      .where(workOrderScopeSql(ctx.permissions.get('maintenance.view')?.scope, ctx))
      .orderBy('r.reportedAt', 'desc')
      .limit(5)
      .execute();
    const unit = row.unitId
      ? await tx.selectFrom('units as u').leftJoin('maintenanceRequests as ur', 'ur.id', 'u.availabilityRequestId').select(['u.availability', 'u.availabilityRequestId', 'ur.reference as forReference', 'u.version']).where('u.id', '=', row.unitId).executeTakeFirst()
      : undefined;
    const emergency = (await emergencyCategories(tx)).includes(row.categoryCode);
    const open = OPEN.includes(row.status);
    const approval = await approvalState(tx, id);
    const activeAssignment = (await assignmentRows(tx, [id], true))[0] ?? null;
    // M3: completion, cost and recharge.
    const work = await tx
      .selectFrom('maintenanceRequests as r')
      .leftJoin('documents as inv', 'inv.id', 'r.supplierInvoiceDocumentId')
      .leftJoin('rentCharges as rc', (join) => join.onRef('rc.maintenanceRequestId', '=', 'r.id'))
      .leftJoin('plannedMaintenance as pm', 'pm.id', 'r.plannedMaintenanceId')
      .select([
        'r.responseBreachedAt', 'r.resolutionBreachedAt', 'r.plannedMaintenanceId', 'pm.title as plannedTitle', sql<string | null>`r.planned_due_on::text`.as('plannedDueOn'),
        'r.completionNote', 'r.supplierInvoiceDocumentId', 'inv.title as invoiceTitle', 'r.reopenReason', 'r.tenantConfirmedAt', 'r.costResponsibility', 'r.actualCost', 'r.currencyCode',
        'rc.id as rechargeId', 'rc.amount as rechargeAmount', 'rc.currencyCode as rechargeCurrency', 'rc.status as rechargeStatus',
      ])
      .where('r.id', '=', id)
      .executeTakeFirstOrThrow();
    const workCurrencies = [work.currencyCode, work.rechargeCurrency].filter((code): code is string => code !== null);
    const workMinor = workCurrencies.length > 0 ? await minorUnits(tx, workCurrencies) : new Map<string, number>();
    const workLogged = await workLoggedTotal(tx, id, work.currencyCode);
    const update = canOnWorkOrder(ctx, 'maintenance.update', access);
    const closer = canOnWorkOrder(ctx, 'maintenance.close', access);
    return {
      ...toSummary(row, assignee),
      description: row.description,
      accessInstructions: row.accessInstructions,
      tenantAvailability: row.tenantAvailability,
      permissionToEnter: row.permissionToEnter,
      reportedBy: row.reportedByContactId
        ? { kind: 'contact', id: row.reportedByContactId, name: row.reporterContactName ?? '' }
        : row.reportedByMembershipId
          ? { kind: 'member', id: row.reportedByMembershipId, name: row.reporterMemberName ?? '' }
          : null,
      triagedAt: row.triagedAt?.toISOString() ?? null,
      triagedBy: row.triagedBy ? { id: row.triagedBy, name: row.triagedByName ?? '' } : null,
      responseDueAt: row.responseDueAt?.toISOString() ?? null,
      resolutionDueAt: row.resolutionDueAt?.toISOString() ?? null,
      firstRespondedAt: row.firstRespondedAt?.toISOString() ?? null,
      businessHoursOnly: row.businessHoursOnly ?? false,
      onHoldReason: row.onHoldReason,
      cancelledReason: row.cancelledReason,
      duplicateOf: row.duplicateOfId ? { id: row.duplicateOfId, name: row.duplicateReference ?? '' } : null,
      completedAt: row.completedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      approvalStatus: row.approvalStatus,
      emergencyCategory: emergency,
      possibleDuplicates: duplicates.map((d) => ({ id: d.id, name: d.reference })),
      unitState: unit
        ? { availability: unit.availability, forWorkOrder: unit.availabilityRequestId ? { id: unit.availabilityRequestId, name: unit.forReference ?? '' } : null, version: unit.version }
        : null,
      canTriage: ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'].includes(row.status) && canOnWorkOrder(ctx, 'maintenance.assign', access),
      canCancel: open && row.status !== 'completed' && canOnWorkOrder(ctx, 'maintenance.close', access),
      canUpdate: open && this.mayPostUpdate(ctx, access),
      estimate: approval.amount,
      approval,
      activeAssignment,
      canAssign: row.triagedAt !== null && ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'].includes(row.status) && canOnWorkOrder(ctx, 'maintenance.assign', access),
      canRecordDecision: row.status === 'awaiting_approval' && row.approvalStatus === 'pending' && canOnWorkOrder(ctx, 'maintenance.approve', access),
      completionNote: work.completionNote,
      supplierInvoice: work.supplierInvoiceDocumentId ? { id: work.supplierInvoiceDocumentId, name: work.invoiceTitle ?? '' } : null,
      reopenReason: work.reopenReason,
      tenantConfirmedAt: work.tenantConfirmedAt?.toISOString() ?? null,
      costResponsibility: work.costResponsibility,
      actualCost: work.actualCost !== null && work.currencyCode ? toMoney(String(work.actualCost), work.currencyCode, workMinor.get(work.currencyCode) ?? 2) : null,
      costSummary: {
        acceptedQuote: approval.basis === 'quote' ? approval.amount : null,
        workLogged: workLogged !== null && work.currencyCode ? toMoney(workLogged, work.currencyCode, workMinor.get(work.currencyCode) ?? 2) : null,
      },
      recharge:
        work.rechargeId && work.rechargeAmount !== null && work.rechargeCurrency
          ? { id: work.rechargeId, amount: toMoney(String(work.rechargeAmount), work.rechargeCurrency, workMinor.get(work.rechargeCurrency) ?? 2), status: work.rechargeStatus ?? '' }
          : null,
      photosRequired: (await photoRequiredCategories(tx)).includes(row.categoryCode),
      canStart: row.status === 'assigned' && activeAssignment !== null && approval.cleared && update,
      canHold: row.status === 'in_progress' && update,
      canResume: row.status === 'on_hold' && update,
      canComplete: row.status === 'in_progress' && update,
      canReopen: row.status === 'completed' && closer,
      canClose: row.status === 'completed' && closer,
      responseBreachedAt: work.responseBreachedAt?.toISOString() ?? null,
      resolutionBreachedAt: work.resolutionBreachedAt?.toISOString() ?? null,
      planned: work.plannedMaintenanceId && work.plannedDueOn ? { schedule: { id: work.plannedMaintenanceId, name: work.plannedTitle ?? '' }, dueOn: work.plannedDueOn } : null,
      version: row.version,
    };
  }

  async history(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderHistoryDto[]> {
    await this.view(tx, ctx, id);
    const rows = await tx
      .selectFrom('maintenanceStatusHistory as h')
      .leftJoin('companyMemberships as m', 'm.id', 'h.changedBy')
      .leftJoin('users as u', 'u.id', 'm.userId')
      .select(['h.fromStatus', 'h.toStatus', 'h.changedAt', 'h.changedBy', 'u.displayName', 'h.note'])
      .where('h.requestId', '=', id)
      .orderBy('h.changedAt')
      .orderBy('h.id')
      .execute();
    return rows.map((row) => ({
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      changedAt: row.changedAt.toISOString(),
      changedBy: row.changedBy ? { id: row.changedBy, name: row.displayName ?? '' } : null,
      note: row.note,
    }));
  }

  async updates(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderUpdateDto[]> {
    await this.view(tx, ctx, id);
    const rows = await tx
      .selectFrom('maintenanceUpdates as x')
      .leftJoin('companyMemberships as m', 'm.id', 'x.authorMembershipId')
      .leftJoin('users as u', 'u.id', 'm.userId')
      .leftJoin('contacts as c', 'c.id', 'x.authorContactId')
      .select(['x.id', 'x.body', 'x.visibility', 'x.authorMembershipId', 'u.displayName as memberName', 'x.authorContactId', 'c.displayName as contactName', 'x.createdAt'])
      .where('x.requestId', '=', id)
      .orderBy('x.createdAt')
      .orderBy('x.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      body: row.body,
      visibility: row.visibility,
      author: row.authorMembershipId
        ? { kind: 'member' as const, id: row.authorMembershipId, name: row.memberName ?? '' }
        : { kind: 'contact' as const, id: row.authorContactId!, name: row.contactName ?? '' },
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // ----------------------------------------------------------------- reporting (MR-2)

  async report(tx: Tx, ctx: TenantContext, body: ReportWorkOrderBody): Promise<WorkOrderDto> {
    const errors: FieldError[] = [];
    const property = await tx.selectFrom('properties').select(['id', 'officeId', 'archivedAt', 'jurisdictionCode']).where('id', '=', body.propertyId).executeTakeFirst();
    // A member reports on properties their maintenance.create scope covers: all, their offices, or (own) properties they can see.
    const scope = ctx.permissions.get('maintenance.create')?.scope;
    const covered =
      property !== undefined &&
      (scope === 'all' || (scope === 'office' && ctx.officeIds.includes(property.officeId)) || (scope === 'own' && (await propertyCovered(tx, ctx, property.id, 'property.view'))));
    if (!property || !covered) throw Problems.validation([{ field: 'propertyId', code: 'not-found', message: 'This property does not exist or you cannot report on it.' }]);
    if (property.archivedAt !== null) errors.push({ field: 'propertyId', code: 'archived', message: 'This property is archived.' });
    if (body.unitId) {
      const unit = await tx.selectFrom('units').select(['propertyId', 'archivedAt']).where('id', '=', body.unitId).executeTakeFirst();
      if (!unit || unit.propertyId !== body.propertyId) errors.push({ field: 'unitId', code: 'not-found', message: 'This unit is not in the property.' });
      else if (unit.archivedAt !== null) errors.push({ field: 'unitId', code: 'archived', message: 'This unit is archived.' });
    }
    // The lease: given, else the unit's live lease.
    let leaseId: string | null = null;
    if (body.leaseId) {
      const lease = await tx.selectFrom('leases').select(['unitId', 'status']).where('id', '=', body.leaseId).executeTakeFirst();
      if (!lease || !body.unitId || lease.unitId !== body.unitId) errors.push({ field: 'leaseId', code: 'other-unit', message: 'The lease is of another unit.' });
      else if (!LIVE_LEASE.includes(lease.status)) errors.push({ field: 'leaseId', code: 'lease-status', message: 'This lease is not running.' });
      else leaseId = body.leaseId;
    } else if (body.unitId) {
      const live = await tx.selectFrom('leases').select('id').where('unitId', '=', body.unitId).where('status', 'in', LIVE_LEASE).executeTakeFirst();
      leaseId = live?.id ?? null;
    }
    let contactId: string | null = null;
    if (body.reportedBy.kind === 'tenant') {
      if (!leaseId) errors.push({ field: 'reportedBy.kind', code: 'no-lease', message: 'There is no running lease, so no tenant to report for.' });
      else {
        const tenant = await tx.selectFrom('leaseParties').select('contactId').where('leaseId', '=', leaseId).where('partyRole', '=', 'tenant').orderBy('isPrimary', 'desc').executeTakeFirst();
        if (!tenant) errors.push({ field: 'reportedBy.kind', code: 'no-tenant', message: 'The lease has no tenant.' });
        else contactId = tenant.contactId;
      }
    } else if (body.reportedBy.kind === 'contact') {
      const contact = body.reportedBy.contactId
        ? await tx.selectFrom('contacts').select(['id', 'isAnonymised', 'mergedIntoContactId', 'archivedAt']).where('id', '=', body.reportedBy.contactId).executeTakeFirst()
        : undefined;
      if (!contact || contact.isAnonymised || contact.mergedIntoContactId !== null || contact.archivedAt !== null) {
        errors.push({ field: 'reportedBy.contactId', code: 'not-found', message: 'Choose a contact who reported it.' });
      } else contactId = contact.id;
    }
    const categoryError = await checkPicklistCode(tx, 'maintenance_category', body.categoryCode, property.jurisdictionCode.slice(0, 2), 'categoryCode');
    if (categoryError) errors.push(categoryError);
    // X-I4: from an inspection item of this place, which the member may see; its photos are carried below.
    if (body.inspectionItemId) {
      const item = await tx
        .selectFrom('inspectionItems as it')
        .innerJoin('inspections as i', 'i.id', 'it.inspectionId')
        .select(['i.id as inspectionId', 'i.propertyId', 'i.unitId'])
        .where('it.id', '=', body.inspectionItemId)
        .executeTakeFirst();
      const access = item ? await inspectionAccess(tx, item.inspectionId) : null;
      if (body.source !== 'inspection') errors.push({ field: 'source', code: 'not-inspection', message: 'A problem from an inspection item has the inspection as its channel.' });
      else if (!item || !access || !canOnInspection(ctx, 'inspection.view', access)) errors.push({ field: 'inspectionItemId', code: 'not-found', message: 'This inspection item does not exist or you cannot see it.' });
      else if (item.propertyId !== body.propertyId || (item.unitId ?? null) !== (body.unitId ?? null)) errors.push({ field: 'inspectionItemId', code: 'other-place', message: 'The inspection is of another property or unit.' });
    }
    if (errors.length > 0) throw Problems.validation(errors);

    const reference = await nextReference(tx, ctx, 'work_order');
    const inserted = await tx
      .insertInto('maintenanceRequests')
      .values({
        companyId: ctx.companyId,
        reference,
        propertyId: body.propertyId,
        unitId: body.unitId ?? null,
        leaseId,
        source: body.source,
        reportedByContactId: contactId,
        // The member who recorded it, always (their "own" scope, W8-D4); the contact when it is someone else's report.
        reportedByMembershipId: actingMembership(ctx),
        categoryCode: body.categoryCode,
        title: body.title,
        description: body.description,
        accessInstructions: emptyToNull(body.accessInstructions),
        tenantAvailability: emptyToNull(body.tenantAvailability),
        permissionToEnter: body.permissionToEnter ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit.record(tx, ctx, {
      action: 'maintenance.reported',
      entityType: 'maintenance_request',
      entityId: inserted.id,
      metadata: { reference, propertyId: body.propertyId, unitId: body.unitId ?? null, leaseId, source: body.source, categoryCode: body.categoryCode, reportedBy: body.reportedBy.kind },
    });
    await this.audit.emit(tx, ctx, {
      eventType: 'maintenance.reported',
      aggregateType: 'maintenance_request',
      aggregateId: inserted.id,
      payload: { requestId: inserted.id, propertyId: body.propertyId, unitId: body.unitId ?? null, leaseId, emergency: (await emergencyCategories(tx)).includes(body.categoryCode) },
    });
    if (body.inspectionItemId) await this.carryInspectionPhotos(tx, ctx, inserted.id, body.inspectionItemId);
    return this.get(tx, ctx, inserted.id);
  }

  /**
   * X-I4: the clean photos of the inspection item become "before" photos of the work order: the same documents,
   * linked to it as well (no copy, so one erasure covers both). Captions stay with the inspection.
   */
  private async carryInspectionPhotos(tx: Tx, ctx: TenantContext, requestId: string, itemId: string): Promise<void> {
    const photos = await tx
      .selectFrom('inspectionItemDocuments as p')
      .innerJoin('documents as d', 'd.id', 'p.documentId')
      .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
      .select('p.documentId')
      .where('p.inspectionItemId', '=', itemId)
      .where('v.scanStatus', '=', 'clean')
      .where('v.mimeType', 'like', 'image/%')
      .where('d.archivedAt', 'is', null)
      .orderBy('p.createdAt')
      .execute();
    if (photos.length === 0) return;
    const member = actingMembership(ctx);
    await tx
      .insertInto('documentLinks')
      .values(photos.map((photo) => ({ companyId: ctx.companyId, documentId: photo.documentId, entityType: 'maintenance_request', entityId: requestId, linkedBy: member })))
      .execute();
    await tx
      .insertInto('maintenanceRequestDocuments')
      .values(photos.map((photo) => ({ companyId: ctx.companyId, requestId, documentId: photo.documentId, stage: 'before', createdBy: member })))
      .execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.photo_added', entityType: 'maintenance_request', entityId: requestId, metadata: { documentIds: photos.map((photo) => photo.documentId), stage: 'before', fromInspectionItem: itemId } });
  }

  // ----------------------------------------------------------------- triage (MR-4)

  async triage(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: TriageWorkOrderBody): Promise<WorkOrderDto> {
    const current = await this.lock(tx, ctx, id, expectedVersion, 'maintenance.assign');
    if (!['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'].includes(current.status)) {
      throw Problems.businessRule(`A ${current.status.replace('_', ' ')} work order is not triaged.`);
    }
    if (body.duplicateOfId) {
      if (body.priorityCode || body.unitUnderMaintenance) {
        throw Problems.validation([{ field: 'duplicateOfId', code: 'exclusive', message: 'A duplicate is cancelled, not prioritised.' }]);
      }
      return this.cancel(tx, ctx, id, expectedVersion, { reason: '', duplicateOfId: body.duplicateOfId }, 'maintenance.assign');
    }
    if (!body.priorityCode) throw Problems.validation([{ field: 'priorityCode', code: 'required', message: 'Choose a priority.' }]);
    const policy = (await effectivePolicies(tx, ctx)).find((candidate) => candidate.priorityCode === body.priorityCode);
    if (!policy) throw Problems.validation([{ field: 'priorityCode', code: 'unknown-code', message: `"${body.priorityCode}" is not a priority.` }]);
    if (body.unitUnderMaintenance && !current.unitId) {
      throw Problems.validation([{ field: 'unitUnderMaintenance', code: 'no-unit', message: 'Common-area work has no unit to mark.' }]);
    }
    if (body.unitUnderMaintenance && !(await propertyCovered(tx, ctx, current.propertyId, 'property.update'))) {
      throw Problems.forbidden('Marking the unit "Under maintenance" needs property.update for this property.');
    }

    const start = current.triagedAt ?? new Date();
    const due = await this.dueTimes(tx, current.propertyId, start, policy);
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    if (current.priorityCode !== policy.priorityCode) changes['priority'] = { old: current.priorityCode, new: policy.priorityCode };
    if (current.responseDueAt?.getTime() !== due.response.getTime()) changes['responseDueAt'] = { old: current.responseDueAt?.toISOString() ?? null, new: due.response.toISOString() };
    if (current.resolutionDueAt?.getTime() !== due.resolution.getTime()) changes['resolutionDueAt'] = { old: current.resolutionDueAt?.toISOString() ?? null, new: due.resolution.toISOString() };
    if (Object.keys(changes).length > 0 || current.slaPolicyId !== policy.id) {
      await tx
        .updateTable('maintenanceRequests')
        .set({
          slaPolicyId: policy.id,
          priorityCode: policy.priorityCode,
          responseDueAt: due.response,
          resolutionDueAt: due.resolution,
          ...(current.triagedAt ? {} : { triagedAt: start, triagedBy: actingMembership(ctx) }),
        })
        .where('id', '=', id)
        .execute();
      await this.audit.record(tx, ctx, {
        action: current.triagedAt ? 'maintenance.reprioritised' : 'maintenance.triaged',
        entityType: 'maintenance_request',
        entityId: id,
        changes,
        metadata: { businessHoursOnly: policy.businessHoursOnly, clockStartedAt: start.toISOString() },
      });
      await this.audit.emit(tx, ctx, {
        eventType: 'maintenance.triaged',
        aggregateType: 'maintenance_request',
        aggregateId: id,
        payload: { requestId: id, priorityCode: policy.priorityCode, responseDueAt: due.response.toISOString(), resolutionDueAt: due.resolution.toISOString() },
      });
    }
    if (body.unitUnderMaintenance && current.unitId) {
      const unit = await tx.selectFrom('units').select(['version', 'availability', 'availabilityRequestId']).where('id', '=', current.unitId).executeTakeFirstOrThrow();
      if (unit.availability !== 'under_maintenance' || unit.availabilityRequestId !== id) {
        await this.units.setAvailability(tx, ctx, current.unitId, unit.version, { availability: 'under_maintenance', note: `Work order ${current.reference}`, workOrderId: id });
      }
    }
    return this.get(tx, ctx, id);
  }

  // ----------------------------------------------------------------- cancel (MR-8)

  async cancel(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: CancelWorkOrderBody, permission = 'maintenance.close'): Promise<WorkOrderDto> {
    const current = await this.lock(tx, ctx, id, expectedVersion, permission);
    if (!['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'].includes(current.status)) {
      throw Problems.businessRule(current.status === 'completed' ? 'A completed work order is closed, not cancelled.' : `This work order is ${current.status}.`);
    }
    let reason = body.reason;
    let duplicateOf: { id: string; reference: string } | null = null;
    if (body.duplicateOfId) {
      const other = await tx.selectFrom('maintenanceRequests').select(['id', 'reference', 'propertyId', 'status']).where('id', '=', body.duplicateOfId).executeTakeFirst();
      const access = other ? await workOrderAccess(tx, other.id) : null;
      if (!other || !access || !canOnWorkOrder(ctx, 'maintenance.view', access) || other.id === id) {
        throw Problems.validation([{ field: 'duplicateOfId', code: 'not-found', message: 'Choose the work order this one repeats.' }]);
      }
      if (other.propertyId !== current.propertyId) throw Problems.validation([{ field: 'duplicateOfId', code: 'other-property', message: 'A duplicate is of a work order on the same property.' }]);
      if (other.status === 'cancelled') throw Problems.validation([{ field: 'duplicateOfId', code: 'cancelled', message: 'That work order is cancelled itself.' }]);
      duplicateOf = { id: other.id, reference: other.reference };
      if (reason.trim().length < 3) reason = `Duplicate of ${other.reference}`;
    }
    if (reason.trim().length < 3) throw Problems.validation([{ field: 'reason', code: 'required', message: 'Say why it is cancelled.' }]);
    await tx.updateTable('maintenanceRequests').set({ status: 'cancelled', cancelledReason: reason.trim(), duplicateOfId: duplicateOf?.id ?? null }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, {
      action: 'maintenance.cancelled',
      entityType: 'maintenance_request',
      entityId: id,
      changes: { status: { old: current.status, new: 'cancelled' } },
      metadata: { duplicateOf: duplicateOf?.reference ?? null },
    });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.cancelled', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, duplicateOfId: duplicateOf?.id ?? null } });
    return this.get(tx, ctx, id);
  }

  // ----------------------------------------------------------------- updates (MR-3)

  async postUpdate(tx: Tx, ctx: TenantContext, id: string, body: PostWorkOrderUpdateBody): Promise<WorkOrderUpdateDto[]> {
    const access = await this.view(tx, ctx, id);
    if (!this.mayPostUpdate(ctx, access)) throw Problems.forbidden('You cannot post updates on this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select(['status', 'firstRespondedAt']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (current.status === 'closed' || current.status === 'cancelled') throw Problems.businessRule(`This work order is ${current.status}.`);
    const inserted = await tx
      .insertInto('maintenanceUpdates')
      .values({ companyId: ctx.companyId, requestId: id, body: body.body, visibility: body.visibility, authorMembershipId: actingMembership(ctx) })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The first update the tenant sees is the first response (P8-D5).
    const toTenant = body.visibility === 'tenant' || body.visibility === 'all_parties';
    if (toTenant && current.firstRespondedAt === null) {
      await tx.updateTable('maintenanceRequests').set({ firstRespondedAt: sql<Date>`now()` }).where('id', '=', id).execute();
    }
    await this.audit.record(tx, ctx, { action: 'maintenance.update_posted', entityType: 'maintenance_request', entityId: id, metadata: { updateId: inserted.id, visibility: body.visibility, firstResponse: toTenant && current.firstRespondedAt === null } });
    if (body.visibility !== 'internal') {
      await this.audit.emit(tx, ctx, { eventType: 'maintenance.update_posted', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, updateId: inserted.id, visibility: body.visibility } });
    }
    return this.updates(tx, ctx, id);
  }

  // ----------------------------------------------------------------- helpers

  /** SLA due times from a start (P8-D5, P8-D6): the office's working hours and company closures, in the property's time zone. */
  async dueTimes(tx: Tx, propertyId: string, start: Date, policy: { responseMinutes: number; resolutionMinutes: number; businessHoursOnly: boolean }): Promise<{ response: Date; resolution: Date }> {
    return computeDueTimes(tx, propertyId, start, policy);
  }

  private mayPostUpdate(ctx: TenantContext, access: WorkOrderAccessRow): boolean {
    // Staff with maintenance.update in scope (office staff, the assignee); agents on their own reports (W8-D4).
    return canOnWorkOrder(ctx, 'maintenance.update', access) || (ctx.permissions.get('maintenance.create')?.scope === 'own' && access.reportedByMembershipId === ctx.membershipId);
  }

  private async view(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderAccessRow> {
    const access = await workOrderAccess(tx, id);
    if (!access || !canOnWorkOrder(ctx, 'maintenance.view', access)) throw Problems.notFound();
    return access;
  }

  private async lock(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, permission: string) {
    const access = await this.view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, permission, access)) throw Problems.forbidden('Your role does not allow this for this work order.');
    const current = await tx.selectFrom('maintenanceRequests').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (current.version !== expectedVersion) throw Problems.preconditionFailed();
    return current;
  }
}

function summaryQuery(tx: Tx) {
  return tx
    .selectFrom('maintenanceRequests as r')
    .innerJoin('properties as p', 'p.id', 'r.propertyId')
    .leftJoin('units as u', 'u.id', 'r.unitId')
    .leftJoin('leases as l', 'l.id', 'r.leaseId')
    .leftJoin('slaPolicies as sp', 'sp.id', 'r.slaPolicyId')
    .select([
      'r.id',
      'r.reference',
      'r.status',
      'r.priorityCode',
      'sp.name as priorityName',
      'sp.rank as priorityRank',
      'r.categoryCode',
      'r.title',
      'r.propertyId',
      'p.name as propertyName',
      'p.officeId',
      'p.timezone',
      'r.unitId',
      'u.unitLabel',
      'r.leaseId',
      'l.reference as leaseReference',
      'r.source',
      'r.reportedAt',
      'r.responseDueAt as summaryResponseDue',
      'r.resolutionDueAt as summaryResolutionDue',
      'r.firstRespondedAt',
      'r.responseBreachedAt',
      'r.resolutionBreachedAt',
    ]);
}

type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaryQuery>['execute']>>[number];

function toSummary(row: SummaryRow, assignee: string | null): WorkOrderSummaryDto {
  const running = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'].includes(row.status);
  const kind = row.firstRespondedAt === null ? 'response' : 'resolution';
  const at = kind === 'response' ? row.summaryResponseDue : row.summaryResolutionDue;
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    priority: row.priorityCode ? { code: row.priorityCode, name: row.priorityName ?? row.priorityCode, rank: row.priorityRank ?? 0 } : null,
    categoryCode: row.categoryCode,
    title: row.title,
    property: { id: row.propertyId, name: row.propertyName ?? '' },
    unit: row.unitId ? { id: row.unitId, name: row.unitLabel ?? '' } : null,
    lease: row.leaseId ? { id: row.leaseId, name: row.leaseReference ?? '' } : null,
    officeId: row.officeId,
    timezone: row.timezone,
    source: row.source,
    reportedAt: row.reportedAt.toISOString(),
    due: running && at ? { kind, at: at.toISOString(), breached: at.getTime() < Date.now() } : null,
    assignee,
    slaBreached: { response: row.responseBreachedAt !== null, resolution: row.resolutionBreachedAt !== null },
  };
}

/** The active assignee of each work order: a member's name or a supplier's. */
async function assigneeNames(tx: Tx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .selectFrom('maintenanceAssignments as a')
    .leftJoin('companyMemberships as m', 'm.id', 'a.assigneeMembershipId')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .leftJoin('contacts as c', 'c.id', 'a.supplierContactId')
    .select(['a.requestId', 'u.displayName', 'c.displayName as supplierName'])
    .where('a.requestId', 'in', [...ids])
    .where('a.status', '=', 'active')
    .execute();
  return new Map(rows.map((row) => [row.requestId, row.displayName ?? row.supplierName ?? '']));
}

function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}

/** SLA due times from a start (P8-D5, P8-D6): the office's working hours and company closures, in the property's time zone. */
export async function computeDueTimes(tx: Tx, propertyId: string, start: Date, policy: { responseMinutes: number; resolutionMinutes: number; businessHoursOnly: boolean }): Promise<{ response: Date; resolution: Date }> {
  const property = await tx.selectFrom('properties').select(['officeId', 'timezone']).where('id', '=', propertyId).executeTakeFirstOrThrow();
  const hours = policy.businessHoursOnly ? await officeHours(tx, property.officeId) : null;
  const closed = hours
    ? (await tx
        .selectFrom('companyHolidays')
        .select(sql<string>`holiday_date::text`.as('day'))
        .where((eb) => eb.or([eb('officeId', 'is', null), eb('officeId', '=', property.officeId)]))
        .where(sql<boolean>`holiday_date >= (${start}::timestamptz at time zone ${property.timezone})::date`)
        .execute()).map((row) => row.day)
    : [];
  const { rows } = await sql<{ response: Date; resolution: Date }>`
    select app.maintenance_due_at(${start}::timestamptz, ${policy.responseMinutes}::int, ${policy.businessHoursOnly}, ${property.timezone}, ${hours ? JSON.stringify(hours) : null}::jsonb, ${closed}::date[]) as response,
           app.maintenance_due_at(${start}::timestamptz, ${policy.resolutionMinutes}::int, ${policy.businessHoursOnly}, ${property.timezone}, ${hours ? JSON.stringify(hours) : null}::jsonb, ${closed}::date[]) as resolution`.execute(tx);
  return rows[0]!;
}
