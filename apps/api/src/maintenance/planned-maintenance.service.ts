import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { todayIn } from '../common/dates.js';
import { keysetCondition, type Page, type ParsedListQuery, sortValueSql, toPage } from '../common/list-query.js';
import { type FieldError, Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { nextReference } from '../properties/properties.service.js';
import { propertyCovered } from '../properties/property-access.js';
import { checkPicklistCode } from '../reference/picklists.js';
import { effectivePolicies } from './maintenance-settings.service.js';
import { addDays, after, type Frequency, MAX_INTERVAL, onOrAfter, parseRule, type Recurrence, toRule, upcoming } from './recurrence.js';
import { insuranceOf, supplierRow } from './work-order-dispatch.service.js';
import type { CreatePlannedMaintenanceBody, PlannedMaintenanceDto, UpdatePlannedMaintenanceBody } from './work-orders.dto.js';
import { computeDueTimes } from './work-orders.service.js';

export type PlannedSortField = 'nextDueOn' | 'title';

/** Schedules one planned-maintenance transaction handles (#42 batching). */
export const PLANNED_BATCH = 200;
/** Due dates one schedule may raise in one run, so a long-idle weekly schedule catches up over a few days. */
export const PLANNED_CATCH_UP = 24;
/** Work orders one SLA-breach transaction records (#42 batching). */
export const BREACH_BATCH = 500;

const RUNNING = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'];

/**
 * Planned maintenance (Phase 8 readiness §5.6; MNT-08; P8-D12; PM-1, PM-2;
 * W8-S5): schedules per property or unit with a recurrence (weekly, monthly
 * or yearly every n), a lead time, a priority and an optional supplier.
 * The daily job (one run per local day, L7-D8) raises each due date's work
 * order lead-time days before it, once per schedule and due date, triaged
 * with the schedule's priority and assigned to its supplier when their
 * insurance is valid that day; it then moves the schedule to its next due
 * date. Reading needs maintenance.view at office or company scope (not
 * technicians or agents); changes need maintenance.assign for the property.
 */
@Injectable()
export class PlannedMaintenanceService {
  constructor(private readonly audit: AuditService) {}

  async list(tx: Tx, ctx: TenantContext, query: ParsedListQuery<PlannedSortField>): Promise<Page<PlannedMaintenanceDto>> {
    const scope = staffScope(ctx);
    const column = query.sort.field === 'title' ? sql`pm.title` : sql`pm.next_due_on`;
    let qb = baseQuery(tx).select(sortValueSql(column, query.sort.field === 'title' ? 'text' : 'timestamp').as('cursorValue'));
    if (scope === 'office') qb = qb.where('p.officeId', 'in', ctx.officeIds.length > 0 ? ctx.officeIds : ['00000000-0000-0000-0000-000000000000']);
    const f = query.filters;
    if (Array.isArray(f['propertyId'])) qb = qb.where('pm.propertyId', 'in', f['propertyId']);
    if (Array.isArray(f['unitId'])) qb = qb.where('pm.unitId', 'in', f['unitId']);
    if (Array.isArray(f['categoryCode'])) qb = qb.where('pm.categoryCode', 'in', f['categoryCode']);
    // PM-1: inactive schedules are hidden unless asked for.
    const active = Array.isArray(f['active']) ? f['active'][0] : f['active'];
    if (active === 'false') qb = qb.where('pm.isActive', '=', false);
    else if (active !== 'all') qb = qb.where('pm.isActive', '=', true);
    if (query.q) qb = qb.where('pm.title', 'ilike', `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    if (query.cursor) qb = qb.where(keysetCondition(column, 'pm.id', query.sort, query.cursor));
    const rows = await qb.orderBy(column, query.sort.direction).orderBy('pm.id', query.sort.direction).limit(query.limit + 1).execute();
    const last = await lastWorkOrders(tx, rows.map((row) => row.id));
    const manage = await manageable(tx, ctx, rows.map((row) => row.propertyId));
    return toPage(rows, query.limit, (row) => row.cursorValue, (row) => row.id, (row) => toDto(row, last.get(row.id) ?? null, manage.has(row.propertyId)));
  }

  async get(tx: Tx, ctx: TenantContext, id: string): Promise<PlannedMaintenanceDto> {
    const row = await this.visible(tx, ctx, id);
    const last = await lastWorkOrders(tx, [id]);
    return toDto(row, last.get(id) ?? null, (await manageable(tx, ctx, [row.propertyId])).has(row.propertyId));
  }

  /** PM-2: the next due dates of a recurrence from today, without saving anything. */
  preview(ctx: TenantContext, frequency: Frequency, interval: number, startsOn: string, timezone = 'UTC'): string[] {
    staffScope(ctx);
    return upcoming(startsOn, { frequency, interval }, todayIn(timezone), 3);
  }

  async create(tx: Tx, ctx: TenantContext, body: CreatePlannedMaintenanceBody): Promise<PlannedMaintenanceDto> {
    const property = await tx.selectFrom('properties').select(['id', 'timezone', 'jurisdictionCode', 'archivedAt']).where('id', '=', body.propertyId).executeTakeFirst();
    if (!property || !(await propertyCovered(tx, ctx, body.propertyId, 'maintenance.view'))) throw Problems.notFound();
    if (!(await propertyCovered(tx, ctx, body.propertyId, 'maintenance.assign'))) throw Problems.forbidden('Your role does not plan maintenance for this property.');
    if (property.archivedAt !== null) throw Problems.businessRule('This property is archived.');
    const errors: FieldError[] = [];
    if (body.unitId) {
      const unit = await tx.selectFrom('units').select('propertyId').where('id', '=', body.unitId).executeTakeFirst();
      if (!unit || unit.propertyId !== body.propertyId) errors.push({ field: 'unitId', code: 'other-property', message: 'Choose a unit of this property.' });
    }
    const today = todayIn(property.timezone);
    if (body.startsOn < today) errors.push({ field: 'startsOn', code: 'past', message: 'The first due date is today or later.' });
    await checkSchedule(tx, ctx, property.jurisdictionCode, { frequency: body.frequency, interval: body.interval }, body.startsOn, body.categoryCode, body.priorityCode ?? 'planned', body.supplierContactId ?? null, errors);
    if (errors.length > 0) throw Problems.validation(errors);
    const inserted = await tx
      .insertInto('plannedMaintenance')
      .values({
        companyId: ctx.companyId,
        propertyId: body.propertyId,
        unitId: body.unitId ?? null,
        title: body.title,
        description: body.description ?? null,
        categoryCode: body.categoryCode,
        recurrenceRule: toRule({ frequency: body.frequency, interval: body.interval }),
        startsOn: body.startsOn,
        nextDueOn: body.startsOn,
        leadTimeDays: body.leadTimeDays ?? 14,
        supplierContactId: body.supplierContactId ?? null,
        priorityCode: body.priorityCode ?? 'planned',
        createdBy: actingMembership(ctx),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit.record(tx, ctx, {
      action: 'planned_maintenance.created',
      entityType: 'planned_maintenance',
      entityId: inserted.id,
      metadata: { propertyId: body.propertyId, unitId: body.unitId ?? null, rule: toRule({ frequency: body.frequency, interval: body.interval }), startsOn: body.startsOn, leadTimeDays: body.leadTimeDays ?? 14 },
    });
    return this.get(tx, ctx, inserted.id);
  }

  async update(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: UpdatePlannedMaintenanceBody): Promise<PlannedMaintenanceDto> {
    const current = await this.lock(tx, ctx, id, expectedVersion);
    const errors: FieldError[] = [];
    const rule = parseRule(current.recurrenceRule);
    const recurrence: Recurrence = { frequency: body.frequency ?? rule.frequency, interval: body.interval ?? rule.interval };
    const startsOn = body.startsOn ?? current.startsOn;
    const today = todayIn(current.timezone);
    if (body.startsOn !== undefined && body.startsOn !== current.startsOn && body.startsOn < today) errors.push({ field: 'startsOn', code: 'past', message: 'A new first due date is today or later.' });
    const supplier = body.supplierContactId === undefined ? current.supplierContactId : body.supplierContactId;
    await checkSchedule(tx, ctx, current.jurisdictionCode, recurrence, startsOn, body.categoryCode ?? current.categoryCode, body.priorityCode ?? current.priorityCode, body.supplierContactId ?? null, errors);
    if (errors.length > 0) throw Problems.validation(errors);
    const replanned = body.frequency !== undefined || body.interval !== undefined || body.startsOn !== undefined;
    const values = {
      title: body.title ?? current.title,
      description: body.description === undefined ? current.description : body.description,
      categoryCode: body.categoryCode ?? current.categoryCode,
      recurrenceRule: toRule(recurrence),
      startsOn,
      nextDueOn: replanned ? await nextUnraised(tx, id, startsOn, recurrence, today > startsOn ? today : startsOn) : current.nextDueOn,
      leadTimeDays: body.leadTimeDays ?? current.leadTimeDays,
      supplierContactId: supplier,
      priorityCode: body.priorityCode ?? current.priorityCode,
    };
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    for (const [key, value] of Object.entries(values)) {
      const before = (current as Record<string, unknown>)[key];
      if (before !== value && key !== 'description') changes[key] = { old: before ?? null, new: value ?? null };
    }
    if (values.description !== current.description) changes['description'] = { old: '[text]', new: '[text]' };
    if (Object.keys(changes).length === 0) return this.get(tx, ctx, id);
    await tx.updateTable('plannedMaintenance').set(values).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'planned_maintenance.updated', entityType: 'planned_maintenance', entityId: id, changes });
    return this.get(tx, ctx, id);
  }

  async setActive(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, active: boolean): Promise<PlannedMaintenanceDto> {
    const current = await this.lock(tx, ctx, id, expectedVersion);
    if (current.isActive === active) throw Problems.businessRule(active ? 'This schedule is active.' : 'This schedule is inactive.');
    const today = todayIn(current.timezone);
    // Reactivated, it continues from today: due dates passed while inactive are not raised.
    const nextDueOn = active ? await nextUnraised(tx, id, current.startsOn, parseRule(current.recurrenceRule), today > current.startsOn ? today : current.startsOn) : current.nextDueOn;
    await tx.updateTable('plannedMaintenance').set({ isActive: active, nextDueOn }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: active ? 'planned_maintenance.activated' : 'planned_maintenance.deactivated', entityType: 'planned_maintenance', entityId: id, metadata: { nextDueOn } });
    return this.get(tx, ctx, id);
  }

  private async visible(tx: Tx, ctx: TenantContext, id: string) {
    const scope = staffScope(ctx);
    const row = await baseQuery(tx).where('pm.id', '=', id).executeTakeFirst();
    if (!row || (scope === 'office' && !ctx.officeIds.includes(row.officeId))) throw Problems.notFound();
    return row;
  }

  private async lock(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number) {
    const row = await this.visible(tx, ctx, id);
    if (!(await propertyCovered(tx, ctx, row.propertyId, 'maintenance.assign'))) throw Problems.forbidden('Your role does not plan maintenance for this property.');
    const locked = await tx.selectFrom('plannedMaintenance').select('version').where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (locked.version !== expectedVersion) throw Problems.preconditionFailed();
    return row;
  }
}

// ----------------------------------------------------------------- the daily job (L7-D8, W8-S5)

/**
 * One batch of the daily planned-maintenance job of a company: active
 * schedules whose next due date less the lead time has come in the property's
 * time zone. Each due date that has come gets its work order (once per
 * schedule and due date), at most PLANNED_CATCH_UP per schedule per run; the
 * schedule then moves to its next due date.
 */
export async function plannedMaintenanceBatch(
  tx: Tx,
  ctx: TenantContext,
  audit: AuditService,
  options: { afterId: string | null; now: Date; limit?: number },
): Promise<{ schedules: number; raised: number; lastId: string | null }> {
  const limit = options.limit ?? PLANNED_BATCH;
  const { rows } = await sql<{
    id: string; propertyId: string; unitId: string | null; title: string; description: string | null; categoryCode: string; recurrenceRule: string;
    startsOn: string; nextDueOn: string; leadTimeDays: number; supplierContactId: string | null; priorityCode: string; timezone: string; today: string;
  }>`
    select s.id, s.property_id as "propertyId", s.unit_id as "unitId", s.title, s.description, s.category_code as "categoryCode", s.recurrence_rule as "recurrenceRule",
           s.starts_on::text as "startsOn", s.next_due_on::text as "nextDueOn", s.lead_time_days as "leadTimeDays", s.supplier_contact_id as "supplierContactId",
           s.priority_code as "priorityCode", p.timezone, local.today::text as today
      from planned_maintenance s
      join properties p on p.id = s.property_id
      cross join lateral (select (${options.now}::timestamptz at time zone p.timezone)::date as today) local
     where s.company_id = ${ctx.companyId}::uuid and s.is_active and p.archived_at is null
       and s.next_due_on - s.lead_time_days <= local.today
       and (${options.afterId}::uuid is null or s.id > ${options.afterId}::uuid)
     order by s.id
     limit ${limit}`.execute(tx);
  if (rows.length === 0) return { schedules: 0, raised: 0, lastId: null };
  const policies = await effectivePolicies(tx, ctx);
  let raised = 0;
  for (const schedule of rows) {
    const recurrence = parseRule(schedule.recurrenceRule);
    let due = schedule.nextDueOn;
    for (let count = 0; count < PLANNED_CATCH_UP && addDays(due, -schedule.leadTimeDays) <= schedule.today; count += 1) {
      if (await raise(tx, ctx, audit, schedule, due, policies, options.now)) raised += 1;
      due = after(schedule.startsOn, recurrence, due);
    }
    await tx.updateTable('plannedMaintenance').set({ nextDueOn: due }).where('id', '=', schedule.id).execute();
  }
  return { schedules: rows.length, raised, lastId: rows.at(-1)!.id };
}

async function raise(
  tx: Tx,
  ctx: TenantContext,
  audit: AuditService,
  schedule: { id: string; propertyId: string; unitId: string | null; title: string; description: string | null; categoryCode: string; supplierContactId: string | null; priorityCode: string; today: string },
  dueOn: string,
  policies: Awaited<ReturnType<typeof effectivePolicies>>,
  now: Date,
): Promise<boolean> {
  const exists = await tx.selectFrom('maintenanceRequests').select('id').where('plannedMaintenanceId', '=', schedule.id).where('plannedDueOn', '=', dueOn).executeTakeFirst();
  if (exists) return false;
  // The schedule's priority as in force today; a priority the company no longer has falls back to "planned".
  const policy = policies.find((p) => p.priorityCode === schedule.priorityCode) ?? policies.find((p) => p.priorityCode === 'planned') ?? policies.at(-1)!;
  const due = await computeDueTimes(tx, schedule.propertyId, now, policy);
  const lease = schedule.unitId
    ? await tx.selectFrom('leases').select('id').where('unitId', '=', schedule.unitId).where('status', 'in', ['active', 'periodic', 'notice_given']).executeTakeFirst()
    : undefined;
  const reference = await nextReference(tx, ctx, 'work_order');
  const inserted = await tx
    .insertInto('maintenanceRequests')
    .values({
      companyId: ctx.companyId,
      reference,
      propertyId: schedule.propertyId,
      unitId: schedule.unitId,
      leaseId: lease?.id ?? null,
      source: 'planned',
      categoryCode: schedule.categoryCode,
      title: schedule.title,
      description: schedule.description ?? schedule.title,
      plannedMaintenanceId: schedule.id,
      plannedDueOn: dueOn,
      slaPolicyId: policy.id,
      priorityCode: policy.priorityCode,
      triagedAt: now,
      responseDueAt: due.response,
      resolutionDueAt: due.resolution,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // The schedule's supplier takes the job when their insurance is valid that day (P8-D7); otherwise it waits to be assigned.
  let supplierSkipped: string | null = null;
  if (schedule.supplierContactId) {
    const supplier = await supplierRow(tx, schedule.supplierContactId);
    const insurance = supplier ? (await insuranceOf(tx, [supplier.id], schedule.today)).get(supplier.id) : undefined;
    if (!supplier) supplierSkipped = 'not-supplier';
    else if (insurance?.status !== 'valid' && insurance?.status !== 'expiring') supplierSkipped = 'insurance';
    else {
      await tx.insertInto('maintenanceAssignments').values({ companyId: ctx.companyId, requestId: inserted.id, supplierContactId: supplier.id, assignedBy: null }).execute();
      await tx.updateTable('maintenanceRequests').set({ status: 'assigned', firstRespondedAt: sql<Date>`now()` }).where('id', '=', inserted.id).execute();
    }
  }
  await audit.record(tx, ctx, {
    action: 'maintenance.planned_raised',
    entityType: 'maintenance_request',
    entityId: inserted.id,
    metadata: { plannedMaintenanceId: schedule.id, dueOn, priority: policy.priorityCode, supplierAssigned: Boolean(schedule.supplierContactId) && supplierSkipped === null, supplierSkipped },
  });
  await audit.emit(tx, ctx, {
    eventType: 'maintenance.reported',
    aggregateType: 'maintenance_request',
    aggregateId: inserted.id,
    payload: { requestId: inserted.id, source: 'planned', plannedMaintenanceId: schedule.id, dueOn },
  });
  return true;
}

// ----------------------------------------------------------------- the SLA breach job (P8-D5)

/**
 * One batch of the SLA-breach job of a company: running work orders whose
 * response or resolution due time has passed without it get the breach
 * recorded at the due time, audited and announced once
 * (maintenance.sla_breached, for notifications with Phase 12). A due time
 * counts as passed by the database clock too, which the database rule uses.
 */
export async function slaBreachBatch(tx: Tx, ctx: TenantContext, audit: AuditService, options: { now: Date; limit?: number }): Promise<{ flagged: number }> {
  const limit = options.limit ?? BREACH_BATCH;
  let flagged = 0;
  for (const kind of ['response', 'resolution'] as const) {
    const due = kind === 'response' ? sql.ref('response_due_at') : sql.ref('resolution_due_at');
    const breached = kind === 'response' ? sql.ref('response_breached_at') : sql.ref('resolution_breached_at');
    const { rows } = await sql<{ id: string; dueAt: Date }>`
      update maintenance_requests r set ${breached} = r.${due}
       where r.id in (select x.id from maintenance_requests x
                       where x.company_id = ${ctx.companyId}::uuid and x.${breached} is null and x.status = any (${RUNNING}::text[])
                         and x.${due} <= least(${options.now}::timestamptz, now())
                         ${kind === 'response' ? sql`and x.first_responded_at is null` : sql``}
                       order by x.${due}, x.id
                       limit ${limit})
      returning r.id, r.${due} as "dueAt"`.execute(tx);
    if (rows.length > 0) {
      await audit.recordMany(tx, ctx, rows.map((row) => ({ action: 'maintenance.sla_breached', entityType: 'maintenance_request', entityId: row.id, metadata: { kind, dueAt: row.dueAt.toISOString() } })));
      await audit.emitMany(tx, ctx, rows.map((row) => ({ eventType: 'maintenance.sla_breached', aggregateType: 'maintenance_request', aggregateId: row.id, payload: { requestId: row.id, kind, dueAt: row.dueAt.toISOString() } })));
    }
    flagged += rows.length;
  }
  return { flagged };
}

// ----------------------------------------------------------------- shared

function staffScope(ctx: TenantContext): 'all' | 'office' {
  const scope = ctx.permissions.get('maintenance.view')?.scope;
  if (scope === 'all' || scope === 'office') return scope;
  throw Problems.forbidden('Planned maintenance is managed by the office.');
}

function baseQuery(tx: Tx) {
  return tx
    .selectFrom('plannedMaintenance as pm')
    .innerJoin('properties as p', 'p.id', 'pm.propertyId')
    .leftJoin('units as u', 'u.id', 'pm.unitId')
    .leftJoin('contacts as c', 'c.id', 'pm.supplierContactId')
    .select([
      'pm.id', 'pm.title', 'pm.description', 'pm.propertyId', 'p.name as propertyName', 'p.officeId', 'p.timezone', 'p.jurisdictionCode', 'pm.unitId', 'u.unitLabel',
      'pm.categoryCode', 'pm.recurrenceRule', 'pm.leadTimeDays', 'pm.supplierContactId', 'c.displayName as supplierName', 'pm.priorityCode', 'pm.isActive', 'pm.version',
      sql<string>`pm.starts_on::text`.as('startsOn'),
      sql<string>`pm.next_due_on::text`.as('nextDueOn'),
    ]);
}
type Row = Awaited<ReturnType<ReturnType<typeof baseQuery>['execute']>>[number];

function toDto(row: Row, lastWorkOrder: { id: string; name: string } | null, canManage: boolean): PlannedMaintenanceDto {
  const recurrence = parseRule(row.recurrenceRule);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    property: { id: row.propertyId, name: row.propertyName ?? '' },
    unit: row.unitId ? { id: row.unitId, name: row.unitLabel ?? '' } : null,
    categoryCode: row.categoryCode,
    frequency: recurrence.frequency,
    interval: recurrence.interval,
    startsOn: row.startsOn,
    nextDueOn: row.nextDueOn,
    leadTimeDays: row.leadTimeDays,
    raisesOn: addDays(row.nextDueOn, -row.leadTimeDays),
    upcoming: upcoming(row.startsOn, recurrence, row.nextDueOn, 3),
    priorityCode: row.priorityCode,
    supplier: row.supplierContactId ? { id: row.supplierContactId, name: row.supplierName ?? '' } : null,
    isActive: row.isActive,
    lastWorkOrder,
    canManage,
    version: row.version,
  };
}

async function lastWorkOrders(tx: Tx, ids: readonly string[]): Promise<Map<string, { id: string; name: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .selectFrom('maintenanceRequests')
    .select(['id', 'reference', 'plannedMaintenanceId'])
    .distinctOn('plannedMaintenanceId')
    .where('plannedMaintenanceId', 'in', [...ids])
    .orderBy('plannedMaintenanceId')
    .orderBy('plannedDueOn', 'desc')
    .execute();
  return new Map(rows.map((row) => [row.plannedMaintenanceId!, { id: row.id, name: row.reference }]));
}

async function manageable(tx: Tx, ctx: TenantContext, propertyIds: readonly string[]): Promise<Set<string>> {
  const grant = ctx.permissions.get('maintenance.assign');
  if (!grant || propertyIds.length === 0) return new Set();
  const allowed = new Set<string>();
  for (const id of new Set(propertyIds)) if (await propertyCovered(tx, ctx, id, 'maintenance.assign')) allowed.add(id);
  return allowed;
}

/** The first due date on or after `from` that has no work order yet. */
async function nextUnraised(tx: Tx, id: string, startsOn: string, recurrence: Recurrence, from: string): Promise<string> {
  let due = onOrAfter(startsOn, recurrence, from);
  const raised = new Set(
    (await tx.selectFrom('maintenanceRequests').select(sql<string>`planned_due_on::text`.as('dueOn')).where('plannedMaintenanceId', '=', id).where('plannedDueOn', '>=', due).execute()).map((row) => row.dueOn),
  );
  while (raised.has(due)) due = after(startsOn, recurrence, due);
  return due;
}

async function checkSchedule(
  tx: Tx,
  ctx: TenantContext,
  jurisdiction: string,
  recurrence: Recurrence,
  startsOn: string,
  categoryCode: string,
  priorityCode: string,
  supplierContactId: string | null,
  errors: FieldError[],
): Promise<void> {
  const parsed = new Date(`${startsOn}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== startsOn) errors.push({ field: 'startsOn', code: 'invalid', message: 'Use a real date such as 2027-03-31.' });
  if (recurrence.interval > MAX_INTERVAL[recurrence.frequency]) {
    errors.push({ field: 'interval', code: 'range', message: `Repeat at most every ${MAX_INTERVAL[recurrence.frequency]} ${recurrence.frequency === 'weekly' ? 'weeks' : recurrence.frequency === 'monthly' ? 'months' : 'years'}.` });
  }
  const categoryError = await checkPicklistCode(tx, 'maintenance_category', categoryCode, jurisdiction.slice(0, 2), 'categoryCode');
  if (categoryError) errors.push(categoryError);
  if (!(await effectivePolicies(tx, ctx)).some((p) => p.priorityCode === priorityCode)) errors.push({ field: 'priorityCode', code: 'unknown', message: 'Choose one of the company\'s priorities.' });
  if (supplierContactId && !(await supplierRow(tx, supplierContactId))) errors.push({ field: 'supplierContactId', code: 'not-supplier', message: 'Choose a contact recorded as a supplier.' });
}
