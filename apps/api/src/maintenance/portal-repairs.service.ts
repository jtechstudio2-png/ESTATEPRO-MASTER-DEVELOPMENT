import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { keysetCondition, type Page, type ParsedListQuery, sortValueSql, toPage } from '../common/list-query.js';
import { toMoney } from '../common/money.js';
import { type FieldError, ProblemError, Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import type { DocumentUploadTicketDto } from '../documents/documents.dto.js';
import { DocumentsService } from '../documents/documents.service.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { landlordContact, landlordUnits, portalContact, portalLeases, RUNNING } from '../portal/portal-access.js';
import { nextReference } from '../properties/properties.service.js';
import { checkPicklistCode } from '../reference/picklists.js';
import { emergencyCategories, emergencyGuidance } from './maintenance-settings.service.js';
import type {
  PortalApprovalDto,
  PortalConfirmBody,
  PortalDecisionBody,
  PortalPhotoUploadBody,
  PortalRepairDto,
  PortalRepairOptionsDto,
  PortalRepairPhotoDto,
  PortalRepairSummaryDto,
  PortalReportRepairBody,
} from './portal-repairs.dto.js';
import { approvalState } from './work-order-dispatch.service.js';

export type Capacity = 'tenant' | 'landlord';
/** The reopen reason a tenant's "not fixed" records; their own words go in their message (erased with them, ADR-009 §7). */
export const TENANT_NOT_FIXED = 'Reported not fixed by the tenant in the portal';

/**
 * Repairs in the tenant and landlord portals (Phase 8 readiness §6; LET-10,
 * LET-11; P8-D9, P8-D10; PT-5, PT-6, PL-3, PL-4). The same work orders and
 * rules as staff use: what a contact sees is decided by the contact-keyed
 * row-level security of P8-0 (requests on their leases as tenant or reported
 * by them; on their properties as landlord; updates for their audience; no
 * work logs, internal notes or, for tenants, costs and quotes), and these
 * reads add the capacity: the tenant pages show what the contact sees as
 * tenant, the landlord pages as landlord. Reports, messages, photos, the
 * tenant's confirmation and the landlord's decision go into the existing
 * workflow (migrations 0042 to 0047); staff triage and assign them as any
 * other report.
 */
@Injectable()
export class PortalRepairsService {
  constructor(
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
  ) {}

  async options(tx: Tx, ctx: TenantContext, capacity: Capacity): Promise<PortalRepairOptionsDto> {
    const contact = viewer(ctx, capacity);
    const places = capacity === 'tenant' ? await tenantPlaces(tx, contact) : await landlordPlaces(tx, contact);
    const emergency = await emergencyCategories(tx);
    const categories = await tx
      .selectFrom('picklistValues')
      .select(['code', 'label'])
      .where('listKey', '=', 'maintenance_category')
      .where('isActive', '=', true)
      .where('countryCode', 'is', null)
      .orderBy('sortOrder')
      .orderBy('code')
      .execute();
    return {
      places,
      categories: categories.map((row) => ({ code: row.code, label: row.label, emergency: emergency.includes(row.code) })),
      emergencyGuidance: await emergencyGuidance(tx),
    };
  }

  async list(tx: Tx, ctx: TenantContext, capacity: Capacity, query: ParsedListQuery<'reportedAt'>): Promise<Page<PortalRepairSummaryDto>> {
    const contact = viewer(ctx, capacity);
    let qb = summaryQuery(tx)
      .select(sortValueSql('r.reportedAt', 'timestamp').as('cursorValue'))
      .where(sql<boolean>`r.id in (select request_id from app.portal_maintenance(${contact}::uuid) where capacity = ${capacity})`);
    const status = query.filters['open'];
    if (status === true || status === 'true') qb = qb.where('r.status', 'not in', ['closed', 'cancelled']);
    if (status === false || status === 'false') qb = qb.where('r.status', 'in', ['closed', 'cancelled']);
    if (query.cursor) qb = qb.where(keysetCondition('r.reportedAt', 'r.id', query.sort, query.cursor));
    const rows = await qb.orderBy('r.reportedAt', query.sort.direction).orderBy('r.id', query.sort.direction).limit(query.limit + 1).execute();
    const extras = await summaryExtras(tx, rows.map((row) => row.id));
    return toPage(rows, query.limit, (row) => row.cursorValue, (row) => row.id, (row) => toSummary(row, extras));
  }

  async get(tx: Tx, ctx: TenantContext, capacity: Capacity, id: string): Promise<PortalRepairDto> {
    const contact = viewer(ctx, capacity);
    const row = await this.visible(tx, contact, capacity, id);
    const extras = await summaryExtras(tx, [id]);
    const [timeline, updates, photos] = await Promise.all([
      tx.selectFrom('maintenanceStatusHistory').select(['toStatus', 'changedAt']).where('requestId', '=', id).orderBy('changedAt').orderBy('id').execute(),
      tx.selectFrom('maintenanceUpdates').select(['id', 'body', 'authorContactId', 'authorMembershipId', 'createdAt']).where('requestId', '=', id).orderBy('createdAt').orderBy('id').execute(),
      photoRows(tx, id, contact),
    ]);
    const reportedByMe = row.reportedByContactId === contact;
    const currencies = [row.currencyCode, row.approvalCurrencyCode].filter((code): code is string => code !== null);
    const minor = currencies.length > 0 ? await minorUnits(tx, currencies) : new Map<string, number>();
    const open = row.status !== 'closed' && row.status !== 'cancelled';
    return {
      ...toSummary(row, extras),
      description: row.description,
      reportedBy: reportedByMe ? 'you' : row.source === 'tenant_portal' ? 'tenant' : row.source === 'landlord_portal' ? 'landlord' : 'agency',
      accessInstructions: reportedByMe ? row.accessInstructions : null,
      tenantAvailability: reportedByMe ? row.tenantAvailability : null,
      permissionToEnter: reportedByMe ? row.permissionToEnter : null,
      timeline: timeline.map((entry) => ({ status: entry.toStatus, at: entry.changedAt.toISOString() })),
      updates: updates.map((update) => ({
        id: update.id,
        body: update.body,
        author: update.authorContactId === contact ? 'you' : update.authorMembershipId ? 'agency' : capacity,
        createdAt: update.createdAt.toISOString(),
      })),
      photos,
      tenantConfirmedAt: row.tenantConfirmedAt?.toISOString() ?? null,
      cost:
        capacity === 'landlord' && row.status === 'closed' && row.actualCost !== null && row.currencyCode && row.costResponsibility
          ? { actualCost: toMoney(String(row.actualCost), row.currencyCode, minor.get(row.currencyCode) ?? 2), responsibility: row.costResponsibility }
          : null,
      approval:
        capacity === 'landlord'
          ? {
              status: row.approvalStatus,
              amount: row.approvalAmount !== null && row.approvalCurrencyCode ? toMoney(String(row.approvalAmount), row.approvalCurrencyCode, minor.get(row.approvalCurrencyCode) ?? 2) : null,
            }
          : null,
      canMessage: open,
      canAddPhoto: open,
      canConfirm: capacity === 'tenant' && row.status === 'completed' && row.tenantConfirmedAt === null,
    };
  }

  /** PT-5, PL-4: a problem reported in the portal, untriaged, for staff to triage like any other report. */
  async report(tx: Tx, ctx: TenantContext, capacity: Capacity, body: PortalReportRepairBody): Promise<PortalRepairDto> {
    const contact = viewer(ctx, capacity);
    const errors: FieldError[] = [];
    let place: { propertyId: string; unitId: string | null; leaseId: string | null } | null = null;
    if (capacity === 'tenant') {
      const lease = body.leaseId ? (await tenantPlaces(tx, contact)).find((p) => p.leaseId === body.leaseId) : undefined;
      if (!body.leaseId) errors.push({ field: 'leaseId', code: 'required', message: 'Choose your tenancy.' });
      else if (!lease) errors.push({ field: 'leaseId', code: 'not-running', message: 'Your tenancy has ended; contact the agency.' });
      else place = { propertyId: lease.property.id, unitId: lease.unit?.id ?? null, leaseId: lease.leaseId };
    } else {
      const places = await landlordPlaces(tx, contact);
      const match = places.find((p) => p.property.id === body.propertyId && (p.unit?.id ?? null) === (body.unitId ?? null));
      if (!body.propertyId) errors.push({ field: 'propertyId', code: 'required', message: 'Choose the property.' });
      else if (!match) errors.push({ field: body.unitId ? 'unitId' : 'propertyId', code: 'not-yours', message: 'Choose one of your properties or units.' });
      else {
        const live = match.unit ? await tx.selectFrom('leases').select('id').where('unitId', '=', match.unit.id).where('status', 'in', [...RUNNING]).executeTakeFirst() : undefined;
        place = { propertyId: match.property.id, unitId: match.unit?.id ?? null, leaseId: live?.id ?? null };
      }
    }
    if (place) {
      const jurisdiction = (await tx.selectFrom('properties').select('jurisdictionCode').where('id', '=', place.propertyId).executeTakeFirstOrThrow()).jurisdictionCode;
      const categoryError = await checkPicklistCode(tx, 'maintenance_category', body.categoryCode, jurisdiction.slice(0, 2), 'categoryCode');
      if (categoryError) errors.push(categoryError);
    }
    if (errors.length > 0 || !place) throw Problems.validation(errors);
    const reference = await nextReference(tx, ctx, 'work_order');
    // No RETURNING: the portal's SELECT policy cannot see a row its own statement inserts.
    const inserted = { id: randomUUID() };
    await tx
      .insertInto('maintenanceRequests')
      .values({
        id: inserted.id,
        companyId: ctx.companyId,
        reference,
        propertyId: place.propertyId,
        unitId: place.unitId,
        leaseId: place.leaseId,
        source: capacity === 'tenant' ? 'tenant_portal' : 'landlord_portal',
        reportedByContactId: contact,
        categoryCode: body.categoryCode,
        title: body.title,
        description: body.description,
        accessInstructions: emptyToNull(body.accessInstructions),
        tenantAvailability: emptyToNull(body.tenantAvailability),
        permissionToEnter: body.permissionToEnter ?? null,
      })
      .execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.reported', entityType: 'maintenance_request', entityId: inserted.id, metadata: { source: capacity === 'tenant' ? 'tenant_portal' : 'landlord_portal', categoryCode: body.categoryCode } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.reported', aggregateType: 'maintenance_request', aggregateId: inserted.id, payload: { requestId: inserted.id, source: capacity === 'tenant' ? 'tenant_portal' : 'landlord_portal' } });
    return this.get(tx, ctx, capacity, inserted.id);
  }

  /** A message to the agency, seen by the contact's audience (tenants or landlords) and staff. */
  async message(tx: Tx, ctx: TenantContext, capacity: Capacity, id: string, body: string): Promise<PortalRepairDto> {
    const contact = viewer(ctx, capacity);
    const row = await this.visible(tx, contact, capacity, id);
    if (row.status === 'closed' || row.status === 'cancelled') throw Problems.businessRule(`This repair is ${row.status}.`);
    const inserted = { id: randomUUID() };
    await tx.insertInto('maintenanceUpdates').values({ id: inserted.id, companyId: ctx.companyId, requestId: id, body, visibility: capacity, authorContactId: contact }).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.update_posted', entityType: 'maintenance_request', entityId: id, metadata: { updateId: inserted.id, visibility: capacity, portal: true } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.update_posted', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, updateId: inserted.id, visibility: capacity, portal: true } });
    return this.get(tx, ctx, capacity, id);
  }

  /** PT-6: "It's fixed", or "Not fixed" (reopens the work, P8-D4) with what is still wrong as their message. */
  async confirm(tx: Tx, ctx: TenantContext, id: string, body: PortalConfirmBody): Promise<PortalRepairDto> {
    const contact = viewer(ctx, 'tenant');
    const row = await this.visible(tx, contact, 'tenant', id);
    if (row.status !== 'completed') throw Problems.businessRule('Only completed work is confirmed.');
    if (row.tenantConfirmedAt !== null) throw Problems.businessRule('You have confirmed this repair.');
    if (body.fixed) {
      await tx.updateTable('maintenanceRequests').set({ tenantConfirmedAt: sql<Date>`now()` }).where('id', '=', id).execute();
      await this.audit.record(tx, ctx, { action: 'maintenance.tenant_confirmed', entityType: 'maintenance_request', entityId: id, metadata: {} });
      await this.audit.emit(tx, ctx, { eventType: 'maintenance.tenant_confirmed', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
      return this.get(tx, ctx, 'tenant', id);
    }
    if (!body.reason) throw Problems.validation([{ field: 'reason', code: 'required', message: 'Tell us what is still wrong.' }]);
    const assigned = await tx.selectFrom('maintenanceAssignments').select('id').where('requestId', '=', id).where('status', '=', 'active').executeTakeFirst();
    if (!assigned) throw Problems.businessRule('The agency will contact you about this repair.');
    const update = { id: randomUUID() };
    await tx.insertInto('maintenanceUpdates').values({ id: update.id, companyId: ctx.companyId, requestId: id, body: body.reason, visibility: 'tenant', authorContactId: contact }).execute();
    await tx.updateTable('maintenanceRequests').set({ status: 'in_progress', reopenReason: TENANT_NOT_FIXED }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.reopened', entityType: 'maintenance_request', entityId: id, metadata: { by: 'tenant', updateId: update.id } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.reopened', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, by: 'tenant' } });
    return this.get(tx, ctx, 'tenant', id);
  }

  /** A photo of the repair, uploaded as staff documents are and scanned before others see it. */
  async startPhoto(tx: Tx, ctx: TenantContext, capacity: Capacity, id: string, body: PortalPhotoUploadBody): Promise<DocumentUploadTicketDto> {
    const contact = viewer(ctx, capacity);
    await this.visible(tx, contact, capacity, id);
    return this.documents.createPortalPhotoUpload(tx, ctx, id, body);
  }

  async confirmPhoto(tx: Tx, ctx: TenantContext, capacity: Capacity, id: string, uploadId: string, caption: string | undefined): Promise<PortalRepairPhotoDto[] | ProblemError> {
    const contact = viewer(ctx, capacity);
    const row = await this.visible(tx, contact, capacity, id);
    if (row.status === 'closed' || row.status === 'cancelled') throw Problems.businessRule(`This repair is ${row.status}.`);
    const recorded = await this.documents.confirmPortalPhotoUpload(tx, ctx, id, uploadId);
    if (recorded instanceof ProblemError) return recorded;
    const exists = await tx.selectFrom('maintenanceRequestDocuments').select('documentId').where('requestId', '=', id).where('documentId', '=', recorded).executeTakeFirst();
    if (!exists) {
      await tx
        .insertInto('maintenanceRequestDocuments')
        .values({ companyId: ctx.companyId, requestId: id, documentId: recorded, stage: 'evidence', caption: caption ?? null, createdByContactId: contact })
        .execute();
      await this.audit.record(tx, ctx, { action: 'maintenance.photo_added', entityType: 'maintenance_request', entityId: id, metadata: { documentId: recorded, stage: 'evidence', portal: true } });
    }
    return photoRows(tx, id, contact);
  }

  // ----------------------------------------------------------------- landlord approvals (PL-3, P8-D9)

  async approvals(tx: Tx, ctx: TenantContext): Promise<PortalApprovalDto[]> {
    const contact = landlordContact(ctx);
    const rows = await summaryQuery(tx)
      .where(sql<boolean>`r.id in (select request_id from app.portal_maintenance(${contact}::uuid) where capacity = 'landlord')`)
      .where('r.status', '=', 'awaiting_approval')
      .where('r.approvalStatus', '=', 'pending')
      .orderBy('r.reportedAt')
      .orderBy('r.id')
      .limit(100)
      .execute();
    const ids = rows.map((row) => row.id);
    const extras = await summaryExtras(tx, ids);
    const suppliers = ids.length === 0 ? [] : (await sql<{ quoteId: string; name: string }>`select quote_id as "quoteId", name from app.portal_quote_suppliers(${ids}::uuid[])`.execute(tx)).rows;
    const out: PortalApprovalDto[] = [];
    for (const row of rows) {
      const state = await approvalState(tx, row.id);
      if (state.landlord?.id !== contact) continue;
      const quote = await tx
        .selectFrom('maintenanceQuotes as q')
        .leftJoin('documents as d', 'd.id', 'q.documentId')
        .select(['q.id', 'q.documentId', 'd.title'])
        .where('q.requestId', '=', row.id)
        .where('q.status', '=', 'accepted')
        .executeTakeFirst();
      out.push({
        workOrder: toSummary(row, extras),
        amount: state.asked ?? state.amount,
        limit: state.limit,
        basis: state.basis,
        supplier: quote ? (suppliers.find((s) => s.quoteId === quote.id)?.name ?? null) : null,
        quoteDocument: quote?.documentId ? { id: quote.documentId, name: quote.title ?? '' } : null,
      });
    }
    return out;
  }

  async decide(tx: Tx, ctx: TenantContext, id: string, body: PortalDecisionBody): Promise<PortalRepairDto> {
    const contact = landlordContact(ctx);
    const row = await this.visible(tx, contact, 'landlord', id);
    if (row.status !== 'awaiting_approval' || row.approvalStatus !== 'pending') throw Problems.businessRule('This repair is not waiting for your decision.');
    const state = await approvalState(tx, id);
    if (state.landlord?.id !== contact) throw Problems.forbidden('This decision is for the landlord of the property\'s management agreement.');
    if (body.decision === 'rejected' && !body.reason) throw Problems.validation([{ field: 'reason', code: 'required', message: 'Tell the agency why.' }]);
    // The database checks the landlord and the pending round again, and rejects the quote with a rejection (migration 0047).
    await sql`select app.portal_decide_approval(${id}::uuid, ${body.decision}, ${body.reason ?? null})`.execute(tx);
    await this.audit.record(tx, ctx, {
      action: body.decision === 'approved' ? 'maintenance.approved' : 'maintenance.rejected',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: { landlordContactId: contact, portal: true, amount: state.asked },
    });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.approval_recorded', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, decision: body.decision, portal: true } });
    return this.get(tx, ctx, 'landlord', id);
  }

  private async visible(tx: Tx, contact: string, capacity: Capacity, id: string) {
    const row = await summaryQuery(tx)
      .select([
        'r.description', 'r.source', 'r.reportedByContactId', 'r.accessInstructions', 'r.tenantAvailability', 'r.permissionToEnter', 'r.tenantConfirmedAt',
        'r.actualCost', 'r.currencyCode', 'r.costResponsibility', 'r.approvalStatus', 'r.approvalAmount', 'r.approvalCurrencyCode',
      ])
      .where('r.id', '=', id)
      .where(sql<boolean>`r.id in (select request_id from app.portal_maintenance(${contact}::uuid) where capacity = ${capacity})`)
      .executeTakeFirst();
    if (!row) throw Problems.notFound();
    return row;
  }
}

// ----------------------------------------------------------------- shared

function viewer(ctx: TenantContext, capacity: Capacity): string {
  return capacity === 'landlord' ? landlordContact(ctx) : portalContact(ctx);
}

function summaryQuery(tx: Tx) {
  return tx
    .selectFrom('maintenanceRequests as r')
    .innerJoin('properties as p', 'p.id', 'r.propertyId')
    .leftJoin('units as u', 'u.id', 'r.unitId')
    .select(['r.id', 'r.reference', 'r.title', 'r.categoryCode', 'r.status', 'r.propertyId', 'p.name as propertyName', 'r.unitId', 'u.unitLabel', 'r.reportedAt', 'r.completedAt', 'r.closedAt']);
}
type SummaryRow = Awaited<ReturnType<ReturnType<typeof summaryQuery>['execute']>>[number];
type Extras = { visits: Map<string, { start: Date | null; end: Date | null }>; names: Map<string, string> };

async function summaryExtras(tx: Tx, ids: readonly string[]): Promise<Extras> {
  if (ids.length === 0) return { visits: new Map(), names: new Map() };
  const visits = await tx.selectFrom('maintenanceAssignments').select(['requestId', 'scheduledStart', 'scheduledEnd']).where('requestId', 'in', [...ids]).where('status', '=', 'active').execute();
  const names = (await sql<{ requestId: string; name: string | null }>`select request_id as "requestId", name from app.portal_maintenance_assignees(${[...ids]}::uuid[])`.execute(tx)).rows;
  return {
    visits: new Map(visits.map((v) => [v.requestId, { start: v.scheduledStart, end: v.scheduledEnd }])),
    names: new Map(names.filter((n) => n.name !== null).map((n) => [n.requestId, n.name!])),
  };
}

function toSummary(row: SummaryRow, extras: Extras): PortalRepairSummaryDto {
  const visit = extras.visits.get(row.id);
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    categoryCode: row.categoryCode,
    status: row.status,
    property: { id: row.propertyId, name: row.propertyName ?? '' },
    unit: row.unitId ? { id: row.unitId, name: row.unitLabel ?? '' } : null,
    reportedAt: row.reportedAt.toISOString(),
    visit: visit && (visit.start || visit.end) ? { start: visit.start?.toISOString() ?? null, end: visit.end?.toISOString() ?? null } : null,
    assignee: extras.names.get(row.id) ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

/** Photos the contact sees: those that passed the scan, and their own (whatever its scan state). */
async function photoRows(tx: Tx, id: string, contact: string): Promise<PortalRepairPhotoDto[]> {
  const rows = await tx
    .selectFrom('maintenanceRequestDocuments as m')
    .innerJoin('documents as d', 'd.id', 'm.documentId')
    .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
    .select(['m.documentId', 'd.title', 'm.stage', 'm.caption', 'm.createdByContactId', 'm.createdAt', 'v.scanStatus'])
    .where('m.requestId', '=', id)
    .orderBy('m.createdAt')
    .orderBy('m.documentId')
    .execute();
  return rows
    .filter((row) => row.scanStatus === 'clean' || row.createdByContactId === contact)
    .map((row) => ({ document: { id: row.documentId, name: row.title }, stage: row.stage, caption: row.caption, mine: row.createdByContactId === contact, createdAt: row.createdAt.toISOString() }));
}

async function tenantPlaces(tx: Tx, contact: string) {
  const leases = (await portalLeases(tx, contact)).filter((lease) => lease.capacity === 'tenant');
  if (leases.length === 0) return [];
  const rows = await tx
    .selectFrom('leases as l')
    .innerJoin('units as u', 'u.id', 'l.unitId')
    .innerJoin('properties as p', 'p.id', 'u.propertyId')
    .select(['l.id', 'u.id as unitId', 'u.unitLabel', 'p.id as propertyId', 'p.name as propertyName'])
    .where('l.id', 'in', leases.map((lease) => lease.leaseId))
    .where('l.status', 'in', [...RUNNING])
    .orderBy('p.name')
    .orderBy('u.unitLabel')
    .execute();
  return rows.map((row) => ({ leaseId: row.id, property: { id: row.propertyId, name: row.propertyName ?? '' }, unit: { id: row.unitId, name: row.unitLabel } }));
}

async function landlordPlaces(tx: Tx, contact: string) {
  const units = await landlordUnits(tx, contact);
  if (units.length === 0) return [];
  const rows = await tx
    .selectFrom('units as u')
    .innerJoin('properties as p', 'p.id', 'u.propertyId')
    .select(['u.id as unitId', 'u.unitLabel', 'p.id as propertyId', 'p.name as propertyName'])
    .where('u.id', 'in', units.map((unit) => unit.unitId))
    .orderBy('p.name')
    .orderBy('u.unitLabel')
    .execute();
  const places: Array<{ leaseId: string | null; property: { id: string; name: string }; unit: { id: string; name: string } | null }> = [];
  for (const propertyId of [...new Set(rows.map((row) => row.propertyId))]) {
    const name = rows.find((row) => row.propertyId === propertyId)!.propertyName ?? '';
    places.push({ leaseId: null, property: { id: propertyId, name }, unit: null });
    for (const row of rows.filter((r) => r.propertyId === propertyId)) places.push({ leaseId: null, property: { id: propertyId, name }, unit: { id: row.unitId, name: row.unitLabel } });
  }
  return places;
}

function emptyToNull(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}
