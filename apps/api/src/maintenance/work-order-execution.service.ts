import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { todayIn } from '../common/dates.js';
import { toMoney, toScaled } from '../common/money.js';
import { type FieldError, Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { DocumentsService } from '../documents/documents.service.js';
import { ChargesService } from '../lettings/charges.service.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { UnitsService } from '../properties/units.service.js';
import { canOnWorkOrder } from './maintenance-access.js';
import { photoRequiredCategories } from './maintenance-settings.service.js';
import { approvalState, checkCurrency, lock, scaledToText, view } from './work-order-dispatch.service.js';
import type { AddPhotoBody, AddWorkLogBody, CloseWorkOrderBody, CompleteWorkOrderBody, WorkLogDto, WorkOrderPhotoDto } from './work-orders.dto.js';

/** Work is recorded on started work, and corrected until the work order is closed (P8-0). */
const WORK_LOGGED = ['in_progress', 'on_hold', 'completed'];

type StoredMaterial = { description: string; quantity: string; unitCost: string };

/**
 * Work orders, M3 (Phase 8 readiness §5.5; MNT-06, MNT-07, §7.3 steps 6
 * and 7; P8-D3, P8-D4, P8-D14, P8-D16; wireframes MR-8 to MR-10, TJ-2, TJ-3;
 * gaps W8-S1, W8-S3). Start (only with someone assigned and the landlord's
 * approval cleared), hold and resume, work logs with labour and materials,
 * photos with a stage, completion with what was done, the required "after"
 * photo and the supplier's invoice, "not fixed" (reopen), and close with the
 * actual cost and who pays: a tenant's share becomes a repair recharge on
 * the lease through the rent charge path (needs rent.manage), and the unit
 * "Under maintenance" for this work order may be made available. The
 * database enforces the transitions and evidence (migrations 0042, 0045);
 * this service checks first to answer with field codes, and adds scope,
 * audit and outbox events. Landlord costs are posted with Finance (Phase 9).
 */
@Injectable()
export class WorkOrderExecutionService {
  constructor(
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
    private readonly charges: ChargesService,
    private readonly units: UnitsService,
  ) {}

  // ----------------------------------------------------------------- start, hold, resume (MR-8, TJ-2)

  async start(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.update');
    if (current.status !== 'assigned') throw Problems.businessRule(`This work order is ${current.status.replace('_', ' ')}; only assigned work is started.`);
    await requireAssignee(tx, id);
    const state = await approvalState(tx, id);
    // Pending decisions keep the work order awaiting approval, refused above.
    if (!state.cleared) throw Problems.businessRule('The landlord must approve this cost before the work starts; ask them first (P8-D9).');
    // A rejection on an earlier, dearer cost no longer holds the work: that round ends (P8-0: a new round goes through pending).
    if (current.approvalStatus === 'rejected') {
      await tx.updateTable('maintenanceRequests').set({ approvalStatus: 'pending' }).where('id', '=', id).execute();
      await tx.updateTable('maintenanceRequests').set({ approvalStatus: 'not_required' }).where('id', '=', id).execute();
    }
    await tx.updateTable('maintenanceRequests').set({ status: 'in_progress' }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.started', entityType: 'maintenance_request', entityId: id, metadata: { approval: current.approvalStatus, approvalRoundClosed: current.approvalStatus === 'rejected' } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.started', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
  }

  async hold(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, reason: string): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.update');
    if (current.status !== 'in_progress') throw Problems.businessRule('Only work in progress is put on hold.');
    await tx.updateTable('maintenanceRequests').set({ status: 'on_hold', onHoldReason: reason }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.held', entityType: 'maintenance_request', entityId: id, metadata: {} });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.held', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
  }

  async resume(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.update');
    if (current.status !== 'on_hold') throw Problems.businessRule('Only work on hold is resumed.');
    await requireAssignee(tx, id);
    await tx.updateTable('maintenanceRequests').set({ status: 'in_progress' }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.resumed', entityType: 'maintenance_request', entityId: id, metadata: {} });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.resumed', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
  }

  // ----------------------------------------------------------------- work logs (TJ-3, MNT-06)

  async workLogs(tx: Tx, ctx: TenantContext, id: string): Promise<WorkLogDto[]> {
    await view(tx, ctx, id);
    return workLogRows(tx, id);
  }

  async addWorkLog(tx: Tx, ctx: TenantContext, id: string, body: AddWorkLogBody): Promise<WorkLogDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.update', access)) throw Problems.forbidden('Your role does not record work on this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select(['status', 'currencyCode']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (!WORK_LOGGED.includes(current.status)) throw Problems.businessRule('Work is recorded once it has started, until the work order is closed.');
    const errors: FieldError[] = [];
    const materials = body.materials ?? [];
    const costed = body.labourCost !== undefined || materials.length > 0;
    if (body.labourMinutes === undefined && !costed && !body.notes) errors.push({ field: 'notes', code: 'empty', message: 'Record time, costs or a note.' });
    let minor = 2;
    if (costed) {
      if (!body.currency) errors.push({ field: 'currency', code: 'required', message: 'Give the currency of the costs.' });
      else if (current.currencyCode && body.currency !== current.currencyCode) {
        errors.push({ field: 'currency', code: 'currency', message: `This work order is costed in ${current.currencyCode}.` });
      } else {
        if (body.labourCost !== undefined) await checkCurrency(tx, body.currency, body.labourCost, 'labourCost', errors);
        // Unit prices may be finer than the currency (up to 4 decimals); each line total is rounded to it.
        if (body.labourCost === undefined) await checkCurrency(tx, body.currency, '0', 'currency', errors);
        minor = (await minorUnits(tx, [body.currency])).get(body.currency) ?? 2;
      }
    }
    const started = body.startedAt ? new Date(body.startedAt) : null;
    const ended = body.endedAt ? new Date(body.endedAt) : null;
    if (started && ended && ended.getTime() < started.getTime()) errors.push({ field: 'endedAt', code: 'range', message: 'The work ends after it starts.' });
    if (errors.length > 0) throw Problems.validation(errors);

    let total = body.labourCost !== undefined ? toScaled(body.labourCost) : 0n;
    for (const line of materials) total += lineTotal(line.quantity, line.unitCost, minor);
    const assignment = await tx.selectFrom('maintenanceAssignments').select('id').where('requestId', '=', id).where('status', '=', 'active').executeTakeFirst();
    const inserted = await tx
      .insertInto('maintenanceWorkLogs')
      .values({
        companyId: ctx.companyId,
        requestId: id,
        assignmentId: assignment?.id ?? null,
        startedAt: started,
        endedAt: ended,
        labourMinutes: body.labourMinutes ?? null,
        labourCost: body.labourCost ?? null,
        materials: JSON.stringify(materials.map((line): StoredMaterial => ({ description: line.description, quantity: line.quantity, unitCost: line.unitCost }))),
        currencyCode: costed ? body.currency! : null,
        cost: costed ? scaledToText(total.toString()) : null,
        notes: body.notes ? body.notes : null,
        recordedBy: actingMembership(ctx),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The first cost names the work order's currency.
    if (costed && !current.currencyCode) await tx.updateTable('maintenanceRequests').set({ currencyCode: body.currency! }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, {
      action: 'maintenance.work_logged',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: { workLogId: inserted.id, labourMinutes: body.labourMinutes ?? null, cost: costed ? { amount: scaledToText(total.toString()), currency: body.currency } : null, materials: materials.length },
    });
    return workLogRows(tx, id);
  }

  // ----------------------------------------------------------------- photos (W8-S1, TJ-3)

  async photos(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderPhotoDto[]> {
    await view(tx, ctx, id);
    return photoRows(tx, id);
  }

  async addPhoto(tx: Tx, ctx: TenantContext, id: string, body: AddPhotoBody): Promise<WorkOrderPhotoDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.update', access)) throw Problems.forbidden('Your role does not add photos to this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select('status').where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (current.status === 'closed' || current.status === 'cancelled') throw Problems.businessRule(`A ${current.status} work order takes no more photos.`);
    await this.documents.assertClean(tx, body.documentId, 'maintenance_request', id, 'documentId');
    const document = await tx
      .selectFrom('documents as d')
      .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
      .select(['d.documentTypeCode', 'v.mimeType'])
      .where('d.id', '=', body.documentId)
      .executeTakeFirstOrThrow();
    if (!document.mimeType.startsWith('image/')) throw Problems.validation([{ field: 'documentId', code: 'not-image', message: 'Choose a photo (JPEG or PNG).' }]);
    const exists = await tx.selectFrom('maintenanceRequestDocuments').select('documentId').where('requestId', '=', id).where('documentId', '=', body.documentId).executeTakeFirst();
    if (exists) throw Problems.businessRule('This photo is already on the work order.');
    await tx
      .insertInto('maintenanceRequestDocuments')
      .values({ companyId: ctx.companyId, requestId: id, documentId: body.documentId, stage: body.stage, caption: body.caption ? body.caption : null, createdBy: actingMembership(ctx) })
      .execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.photo_added', entityType: 'maintenance_request', entityId: id, metadata: { documentId: body.documentId, stage: body.stage } });
    return photoRows(tx, id);
  }

  async removePhoto(tx: Tx, ctx: TenantContext, id: string, documentId: string): Promise<WorkOrderPhotoDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.update', access)) throw Problems.forbidden('Your role does not remove photos from this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select('status').where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    const photo = await tx.selectFrom('maintenanceRequestDocuments').select(['stage']).where('requestId', '=', id).where('documentId', '=', documentId).executeTakeFirst();
    if (!photo) throw Problems.notFound();
    if (['completed', 'closed', 'cancelled'].includes(current.status)) throw Problems.businessRule(`The photos of a ${current.status} work order are kept as evidence.`);
    await tx.deleteFrom('maintenanceRequestDocuments').where('requestId', '=', id).where('documentId', '=', documentId).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.photo_removed', entityType: 'maintenance_request', entityId: id, metadata: { documentId, stage: photo.stage } });
    return photoRows(tx, id);
  }

  // ----------------------------------------------------------------- complete and reopen (MR-9, P8-D16, P8-D4)

  async complete(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: CompleteWorkOrderBody): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.update');
    if (current.status === 'on_hold') throw Problems.businessRule('Resume the work before completing it.');
    if (current.status !== 'in_progress') throw Problems.businessRule('Only work in progress is completed.');
    const active = await tx.selectFrom('maintenanceAssignments').select(['supplierContactId']).where('requestId', '=', id).where('status', '=', 'active').executeTakeFirst();
    const errors: FieldError[] = [];
    if (active?.supplierContactId && !body.invoiceDocumentId) {
      errors.push({ field: 'invoiceDocumentId', code: 'required', message: "Upload the supplier's invoice to complete their job." });
    }
    if ((await photoRequiredCategories(tx)).includes(current.categoryCode) && !(await hasAfterPhoto(tx, id))) {
      errors.push({ field: 'photos', code: 'after-photo', message: 'This category needs a photo of the finished work.' });
    }
    if (errors.length > 0) throw Problems.validation(errors);
    if (body.invoiceDocumentId) {
      await this.documents.assertClean(tx, body.invoiceDocumentId, 'maintenance_request', id, 'invoiceDocumentId');
      const type = (await tx.selectFrom('documents').select('documentTypeCode').where('id', '=', body.invoiceDocumentId).executeTakeFirstOrThrow()).documentTypeCode;
      if (type !== 'invoice') throw Problems.validation([{ field: 'invoiceDocumentId', code: 'not-invoice', message: 'Choose the invoice document.' }]);
    }
    await tx
      .updateTable('maintenanceRequests')
      .set({ status: 'completed', completionNote: body.note, supplierInvoiceDocumentId: body.invoiceDocumentId ?? null })
      .where('id', '=', id)
      .execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.completed', entityType: 'maintenance_request', entityId: id, metadata: { invoiceDocumentId: body.invoiceDocumentId ?? null, supplierJob: Boolean(active?.supplierContactId) } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.completed', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
  }

  /** "Not fixed", from staff reviewing the completion (P8-D4); the tenant's own report is M5. */
  async reopen(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, reason: string): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.close');
    if (current.status !== 'completed') throw Problems.businessRule('Only completed work is reopened.');
    await requireAssignee(tx, id);
    await tx.updateTable('maintenanceRequests').set({ status: 'in_progress', reopenReason: reason }).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.reopened', entityType: 'maintenance_request', entityId: id, metadata: {} });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.reopened', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id } });
  }

  // ----------------------------------------------------------------- close (MR-10, §7.3 step 7, P8-D3, P8-D14)

  async close(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: CloseWorkOrderBody): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.close');
    if (current.status !== 'completed') throw Problems.businessRule('Only completed work is closed.');
    const errors: FieldError[] = [];
    const cost = body.actualCost;
    if (current.currencyCode && cost.currency !== current.currencyCode) {
      errors.push({ field: 'actualCost', code: 'currency', message: `This work order is costed in ${current.currencyCode}.` });
    } else await checkCurrency(tx, cost.currency, cost.amount, 'actualCost', errors);
    if (body.costResponsibility === 'none' && toScaled(cost.amount) !== 0n) {
      errors.push({ field: 'actualCost', code: 'nil', message: 'With no cost to anyone, the actual cost is 0.' });
    }
    let lease: { id: string; currencyCode: string; timezone: string } | null = null;
    if (body.recharge) {
      if (body.costResponsibility !== 'tenant') errors.push({ field: 'recharge', code: 'not-tenant', message: 'Only work the tenant pays for is recharged.' });
      else if (!current.leaseId) errors.push({ field: 'recharge', code: 'no-lease', message: 'This work order is on no lease to recharge.' });
      else {
        lease = (await tx
          .selectFrom('leases as l')
          .innerJoin('units as u', 'u.id', 'l.unitId')
          .innerJoin('properties as p', 'p.id', 'u.propertyId')
          .select(['l.id', 'l.currencyCode', 'p.timezone'])
          .where('l.id', '=', current.leaseId)
          .executeTakeFirst()) ?? null;
        if (!lease) errors.push({ field: 'recharge', code: 'no-lease', message: 'This work order is on no lease to recharge.' });
        else if (lease.currencyCode !== cost.currency) errors.push({ field: 'recharge', code: 'currency', message: `The lease is in ${lease.currencyCode}.` });
        else if (toScaled(body.recharge.amount) === 0n || toScaled(body.recharge.amount) > toScaled(cost.amount)) {
          errors.push({ field: 'recharge.amount', code: 'range', message: 'Recharge more than 0 and at most the actual cost.' });
        }
      }
    }
    let unit: { id: string; version: number } | null = null;
    if (body.makeUnitAvailable) {
      unit = current.unitId
        ? ((await tx.selectFrom('units').select(['id', 'version']).where('id', '=', current.unitId).where('availabilityRequestId', '=', id).where('availability', '=', 'under_maintenance').executeTakeFirst()) ?? null)
        : null;
      if (!unit) errors.push({ field: 'makeUnitAvailable', code: 'not-under-maintenance', message: 'The unit is not "Under maintenance" for this work order.' });
    }
    if (errors.length > 0) throw Problems.validation(errors);

    await tx
      .updateTable('maintenanceRequests')
      .set({ status: 'closed', costResponsibility: body.costResponsibility, currencyCode: cost.currency, actualCost: cost.amount })
      .where('id', '=', id)
      .execute();
    let rechargeId: string | null = null;
    if (body.recharge && lease) {
      const charge = await this.charges.create(
        tx,
        ctx,
        lease.id,
        { chargeType: 'repair_recharge', description: `Repair recharge: ${current.reference}`, dueDate: todayIn(lease.timezone), amount: { amount: body.recharge.amount, currency: lease.currencyCode }, when: 'post' },
        { maintenanceRequestId: id },
      );
      rechargeId = charge.id;
    }
    if (unit) await this.units.setAvailability(tx, ctx, unit.id, unit.version, { availability: 'available' });
    await this.audit.record(tx, ctx, {
      action: 'maintenance.closed',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: { costResponsibility: body.costResponsibility, actualCost: cost, rechargeChargeId: rechargeId, unitMadeAvailable: unit !== null },
    });
    // Landlord costs are posted with Finance in Phase 9 (P8-D3); the event carries what they need.
    await this.audit.emit(tx, ctx, {
      eventType: 'maintenance.closed',
      aggregateType: 'maintenance_request',
      aggregateId: id,
      payload: { requestId: id, costResponsibility: body.costResponsibility, actualCost: cost, rechargeChargeId: rechargeId, supplierInvoiceDocumentId: current.supplierInvoiceDocumentId },
    });
  }
}

// ----------------------------------------------------------------- shared

async function requireAssignee(tx: Tx, id: string): Promise<void> {
  const active = await tx.selectFrom('maintenanceAssignments').select('id').where('requestId', '=', id).where('status', '=', 'active').executeTakeFirst();
  if (!active) throw Problems.businessRule('Assign someone to do the work first.');
}

export async function hasAfterPhoto(tx: Tx, id: string): Promise<boolean> {
  const row = await tx
    .selectFrom('maintenanceRequestDocuments as m')
    .innerJoin('documents as d', 'd.id', 'm.documentId')
    .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
    .select('m.documentId')
    .where('m.requestId', '=', id)
    .where('m.stage', '=', 'after')
    .where('v.scanStatus', '=', 'clean')
    .where('d.archivedAt', 'is', null)
    .executeTakeFirst();
  return row !== undefined;
}

/** quantity (up to 3 decimals) × unit cost (scaled by 10,000), rounded half up to the currency's minor units. */
function lineTotal(quantity: string, unitCost: string, minor: number): bigint {
  const [whole = '0', fraction = ''] = quantity.split('.');
  const quantityMilli = BigInt(whole) * 1000n + BigInt((fraction + '000').slice(0, 3));
  const raw = toScaled(unitCost) * quantityMilli; // scaled by 10,000 × 1,000
  const step = 10n ** BigInt(4 - Math.min(minor, 4)) * 1000n;
  return ((raw + step / 2n) / step) * (step / 1000n);
}

/** The total cost of the work logs of a work order, in its currency (null when none is costed). */
export async function workLoggedTotal(tx: Tx, id: string, currency: string | null): Promise<string | null> {
  if (!currency) return null;
  const row = await tx
    .selectFrom('maintenanceWorkLogs')
    .select(sql<string | null>`sum(cost)::text`.as('total'))
    .where('requestId', '=', id)
    .where('currencyCode', '=', currency)
    .executeTakeFirst();
  return row?.total ?? null;
}

async function workLogRows(tx: Tx, id: string): Promise<WorkLogDto[]> {
  const rows = await tx
    .selectFrom('maintenanceWorkLogs as w')
    .leftJoin('companyMemberships as m', 'm.id', 'w.recordedBy')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .select(['w.id', 'w.startedAt', 'w.endedAt', 'w.labourMinutes', 'w.labourCost', 'w.materials', 'w.currencyCode', 'w.cost', 'w.notes', 'w.recordedBy', 'u.displayName', 'w.createdAt'])
    .where('w.requestId', '=', id)
    .orderBy('w.createdAt')
    .orderBy('w.id')
    .execute();
  const currencies = [...new Set(rows.map((row) => row.currencyCode).filter((code): code is string => code !== null))];
  const minor = currencies.length > 0 ? await minorUnits(tx, currencies) : new Map<string, number>();
  return rows.map((row) => {
    const units = row.currencyCode ? (minor.get(row.currencyCode) ?? 2) : 2;
    const money = (value: string) => toMoney(value, row.currencyCode!, units);
    const materials = Array.isArray(row.materials) ? (row.materials as StoredMaterial[]) : [];
    return {
      id: row.id,
      startedAt: row.startedAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
      labourMinutes: row.labourMinutes,
      labourCost: row.labourCost !== null && row.currencyCode ? money(String(row.labourCost)) : null,
      materials: row.currencyCode
        ? materials.map((line) => ({ description: line.description, quantity: line.quantity, unitCost: money(line.unitCost), total: money(scaledToText(lineTotal(line.quantity, line.unitCost, units).toString())) }))
        : [],
      cost: row.cost !== null && row.currencyCode ? money(String(row.cost)) : null,
      notes: row.notes,
      recordedBy: row.recordedBy ? { id: row.recordedBy, name: row.displayName ?? '' } : null,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

async function photoRows(tx: Tx, id: string): Promise<WorkOrderPhotoDto[]> {
  const rows = await tx
    .selectFrom('maintenanceRequestDocuments as p')
    .innerJoin('documents as d', 'd.id', 'p.documentId')
    .leftJoin('companyMemberships as m', 'm.id', 'p.createdBy')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .leftJoin('contacts as c', 'c.id', 'p.createdByContactId')
    .select(['p.documentId', 'd.title', 'p.stage', 'p.caption', 'p.createdBy', 'u.displayName as memberName', 'p.createdByContactId', 'c.displayName as contactName', 'p.createdAt'])
    .where('p.requestId', '=', id)
    .orderBy('p.createdAt')
    .orderBy('p.documentId')
    .execute();
  return rows.map((row) => ({
    document: { id: row.documentId, name: row.title },
    stage: row.stage as WorkOrderPhotoDto['stage'],
    caption: row.caption,
    addedBy: row.createdBy ? { id: row.createdBy, name: row.memberName ?? '' } : row.createdByContactId ? { id: row.createdByContactId, name: row.contactName ?? '' } : null,
    createdAt: row.createdAt.toISOString(),
  }));
}
