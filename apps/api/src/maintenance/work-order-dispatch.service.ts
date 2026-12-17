import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { todayIn } from '../common/dates.js';
import { type Page, type ParsedListQuery, keysetCondition, sortValueSql, toPage } from '../common/list-query.js';
import { decimalPlaces, type MoneyDto, toMoney, toScaled } from '../common/money.js';
import { type FieldError, Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { DocumentsService } from '../documents/documents.service.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { canOnWorkOrder, type WorkOrderAccessRow, workOrderAccess } from './maintenance-access.js';
import type {
  AddQuoteBody,
  ApprovalStateDto,
  AssignWorkOrderBody,
  QuoteDto,
  RecordDecisionBody,
  RecordInsuranceBody,
  RejectQuoteBody,
  RequestApprovalBody,
  ScheduleVisitBody,
  SupplierDto,
  SupplierInsuranceDto,
  WorkOrderAssignmentDto,
} from './work-orders.dto.js';

export type SupplierSortField = 'name';

/** Statuses in which work can be (re)assigned: triaged and not finished (0044). */
const ASSIGNABLE = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold'];
/** Quotes are taken and accepted before the work starts (M2-D4). */
const QUOTABLE = ['reported', 'assigned'];
const EXPIRING_DAYS = 30;

/**
 * Work orders, M2 (Phase 8 readiness §5.3, §5.4; MNT-04, MNT-05; P8-D7 to
 * P8-D9; wireframes MR-5 to MR-7, SU-1; gaps W8-S2, W8-S6). Assignment to a
 * staff member who can do maintenance work, or to a supplier contact with
 * valid insurance on file (or an override with a reason, by someone with
 * maintenance.approve); one active assignment, reassigning ends the earlier
 * one; the first assignment is a response. Quotes from suppliers, one
 * accepted. Landlord approval when the accepted quote, else the estimate,
 * is above the management agreement's limit, every quoted job when the
 * agreement sets none, and never without an agreement; staff send the
 * request (the landlord decides in the portal with M5) or record a
 * landlord's written decision with its evidence. The database enforces the
 * assignment trail, the frozen quote and the decision (migrations 0042,
 * 0044); this service checks first to answer with field codes, and adds
 * scope, audit and outbox events.
 */
@Injectable()
export class WorkOrderDispatchService {
  constructor(
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
  ) {}

  // ----------------------------------------------------------------- assignment (MR-5)

  async assignments(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderAssignmentDto[]> {
    await view(tx, ctx, id);
    return assignmentRows(tx, [id]);
  }

  async assign(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: AssignWorkOrderBody): Promise<void> {
    const { current, access } = await lock(tx, ctx, id, expectedVersion, 'maintenance.assign');
    if (!ASSIGNABLE.includes(current.status)) throw Problems.businessRule(`This work order is ${current.status}; finished work is not assigned.`);
    if (current.slaPolicyId === null) throw Problems.businessRule('Triage the work order first: its priority starts the clock (§7.3).');
    if ((body.membershipId === undefined) === (body.supplierContactId === undefined)) {
      throw Problems.validation([{ field: 'membershipId', code: 'one-of', message: 'Choose a staff member or a supplier.' }]);
    }
    const property = await tx.selectFrom('properties').select(['officeId', 'timezone']).where('id', '=', current.propertyId).executeTakeFirstOrThrow();
    const errors: FieldError[] = [];
    let override: { reason: string; by: string } | null = null;
    if (body.membershipId) {
      if (!(await canDoMaintenance(tx, body.membershipId, property.officeId))) {
        errors.push({ field: 'membershipId', code: 'not-assignable', message: 'Choose an active member who does maintenance work for this office.' });
      }
      if (body.insuranceOverrideReason) errors.push({ field: 'insuranceOverrideReason', code: 'not-supplier', message: 'Insurance is checked for suppliers only.' });
    } else {
      const supplier = await supplierRow(tx, body.supplierContactId!);
      if (!supplier) errors.push({ field: 'supplierContactId', code: 'not-supplier', message: 'Choose a contact recorded as a supplier.' });
      else {
        const insurance = await insuranceOf(tx, [supplier.id], todayIn(property.timezone));
        const valid = insurance.get(supplier.id)?.status === 'valid' || insurance.get(supplier.id)?.status === 'expiring';
        if (!valid) {
          if (!body.insuranceOverrideReason) {
            errors.push({ field: 'supplierContactId', code: 'insurance', message: `${supplier.name} has no valid insurance on file. Record their insurance, or give a reason to assign them anyway.` });
          } else if (!canOnWorkOrder(ctx, 'maintenance.approve', access)) {
            throw Problems.forbidden('Assigning a supplier without valid insurance needs maintenance.approve (P8-D7).');
          } else override = { reason: body.insuranceOverrideReason, by: actingMembership(ctx)! };
        } else if (body.insuranceOverrideReason) {
          errors.push({ field: 'insuranceOverrideReason', code: 'not-needed', message: 'This supplier has valid insurance on file.' });
        }
      }
    }
    const window = checkWindow(body.scheduledStart, body.scheduledEnd, errors);
    if (errors.length > 0) throw Problems.validation(errors);

    const previous = await tx.selectFrom('maintenanceAssignments').select(['id', 'assigneeMembershipId', 'supplierContactId']).where('requestId', '=', id).where('status', '=', 'active').executeTakeFirst();
    if (previous && (previous.assigneeMembershipId ?? previous.supplierContactId) === (body.membershipId ?? body.supplierContactId)) {
      throw Problems.businessRule('This work order is already assigned to them; change the visit instead.');
    }
    if (previous) await tx.updateTable('maintenanceAssignments').set({ status: 'reassigned' }).where('id', '=', previous.id).execute();
    const inserted = await tx
      .insertInto('maintenanceAssignments')
      .values({
        companyId: ctx.companyId,
        requestId: id,
        assigneeMembershipId: body.membershipId ?? null,
        supplierContactId: body.supplierContactId ?? null,
        scheduledStart: window?.start ?? null,
        scheduledEnd: window?.end ?? null,
        assignedBy: actingMembership(ctx),
        insuranceOverrideReason: override?.reason ?? null,
        insuranceOverrideBy: override?.by ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The first assignment answers the report (P8-D5); Reported becomes Assigned.
    const values: Record<string, unknown> = {};
    if (current.firstRespondedAt === null) values['firstRespondedAt'] = sql<Date>`now()`;
    if (current.status === 'reported') values['status'] = 'assigned';
    if (Object.keys(values).length > 0) await tx.updateTable('maintenanceRequests').set(values).where('id', '=', id).execute();
    await this.audit.record(tx, ctx, {
      action: previous ? 'maintenance.reassigned' : 'maintenance.assigned',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: {
        assignmentId: inserted.id,
        kind: body.membershipId ? 'member' : 'supplier',
        assigneeId: body.membershipId ?? body.supplierContactId,
        previousAssignmentId: previous?.id ?? null,
        scheduledStart: window?.start.toISOString() ?? null,
        insuranceOverride: override !== null,
      },
    });
    await this.audit.emit(tx, ctx, {
      eventType: 'maintenance.assigned',
      aggregateType: 'maintenance_request',
      aggregateId: id,
      payload: { requestId: id, assignmentId: inserted.id, membershipId: body.membershipId ?? null, supplierContactId: body.supplierContactId ?? null, scheduledStart: window?.start.toISOString() ?? null },
    });
  }

  /** Book or move the visit of the active assignment (those who assign, or the assignee). */
  async schedule(tx: Tx, ctx: TenantContext, id: string, body: ScheduleVisitBody): Promise<WorkOrderAssignmentDto[]> {
    const access = await view(tx, ctx, id);
    const active = await tx.selectFrom('maintenanceAssignments').select(['id', 'assigneeMembershipId']).where('requestId', '=', id).where('status', '=', 'active').forUpdate().executeTakeFirst();
    if (!active) throw Problems.businessRule('Assign the work order first.');
    const assignee = active.assigneeMembershipId === ctx.membershipId && canOnWorkOrder(ctx, 'maintenance.update', access);
    if (!canOnWorkOrder(ctx, 'maintenance.assign', access) && !assignee) throw Problems.forbidden('Only those who assign, or the assignee, book the visit.');
    const status = (await tx.selectFrom('maintenanceRequests').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status;
    if (!ASSIGNABLE.includes(status)) throw Problems.businessRule(`This work order is ${status.replace('_', ' ')}.`);
    const errors: FieldError[] = [];
    const window = checkWindow(body.scheduledStart, body.scheduledEnd, errors);
    if (errors.length > 0 || !window) throw Problems.validation(errors.length > 0 ? errors : [{ field: 'scheduledStart', code: 'required', message: 'Give the start and end of the visit.' }]);
    await tx.updateTable('maintenanceAssignments').set({ scheduledStart: window.start, scheduledEnd: window.end }).where('id', '=', active.id).execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.visit_scheduled', entityType: 'maintenance_request', entityId: id, metadata: { assignmentId: active.id, scheduledStart: window.start.toISOString(), scheduledEnd: window.end.toISOString() } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.visit_scheduled', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, assignmentId: active.id, scheduledStart: window.start.toISOString(), scheduledEnd: window.end.toISOString() } });
    return assignmentRows(tx, [id]);
  }

  // ----------------------------------------------------------------- suppliers (SU-1, P8-D7)

  async suppliers(tx: Tx, ctx: TenantContext, query: ParsedListQuery<SupplierSortField>): Promise<Page<SupplierDto>> {
    staffOnly(ctx);
    const today = todayIn((await tx.selectFrom('companies').select('defaultTimezone').where('id', '=', ctx.companyId).executeTakeFirstOrThrow()).defaultTimezone);
    let qb = tx
      .selectFrom('contacts as c')
      .select(['c.id', 'c.displayName'])
      .select(sortValueSql('c.displayName', 'text').as('cursorValue'))
      .where('c.isAnonymised', '=', false)
      .where('c.archivedAt', 'is', null)
      .where('c.mergedIntoContactId', 'is', null)
      .where((eb) => eb.exists(eb.selectFrom('contactRelationships as r').select('r.id').whereRef('r.contactId', '=', 'c.id').where('r.relationshipType', '=', 'supplier').where('r.status', '=', 'active')));
    if (query.q) qb = qb.where('c.displayName', 'ilike', `%${query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    const contactIds = query.filters['contactId'];
    if (Array.isArray(contactIds) && contactIds.length > 0) qb = qb.where('c.id', 'in', contactIds);
    const wanted = query.filters['insurance'];
    if (Array.isArray(wanted) && wanted.length > 0) {
      const expiry = sql<string | null>`(select max(d.expires_on) from documents d
          join document_versions v on v.id = d.current_version_id and v.scan_status = 'clean'
          join document_links k on k.document_id = d.id and k.entity_type = 'contact' and k.entity_id = c.id
         where d.document_type_code = 'insurance' and d.archived_at is null)`;
      qb = qb.where((eb) =>
        eb.or(
          wanted.map((status) => {
            switch (status) {
              case 'missing':
                return eb(expiry, 'is', null);
              case 'expired':
                return eb(expiry, '<', sql<string>`${today}::date`);
              case 'expiring':
                return eb.and([eb(expiry, '>=', sql<string>`${today}::date`), eb(expiry, '<=', sql<string>`${today}::date + ${EXPIRING_DAYS}::int`)]);
              default:
                return eb(expiry, '>', sql<string>`${today}::date + ${EXPIRING_DAYS}::int`);
            }
          }),
        ),
      );
    }
    if (query.cursor) qb = qb.where(keysetCondition('c.displayName', 'c.id', query.sort, query.cursor));
    const rows = await qb.orderBy('c.displayName', query.sort.direction).orderBy('c.id', query.sort.direction).limit(query.limit + 1).execute();
    const ids = rows.map((row) => row.id);
    const insurance = await insuranceOf(tx, ids, today);
    const jobs = ids.length === 0
      ? []
      : await tx
          .selectFrom('maintenanceAssignments')
          .select(['supplierContactId', sql<number>`count(*) filter (where status = 'active')::int`.as('open'), sql<Date | null>`max(assigned_at)`.as('last')])
          .where('supplierContactId', 'in', ids)
          .groupBy('supplierContactId')
          .execute();
    return toPage(rows, query.limit, (row) => row.cursorValue, (row) => row.id, (row) => {
      const job = jobs.find((j) => j.supplierContactId === row.id);
      return { id: row.id, name: row.displayName, insurance: insurance.get(row.id)!, openJobs: job?.open ?? 0, lastAssignedAt: job?.last?.toISOString() ?? null };
    });
  }

  /** Records when a supplier's insurance document ends (P8-D7). */
  async recordInsurance(tx: Tx, ctx: TenantContext, contactId: string, body: RecordInsuranceBody): Promise<SupplierInsuranceDto> {
    staffOnly(ctx);
    if (!ctx.permissions.has('maintenance.assign')) throw Problems.forbidden('Your role does not manage suppliers.');
    const supplier = await supplierRow(tx, contactId);
    if (!supplier) throw Problems.notFound();
    if (!isRealDate(body.expiresOn)) throw Problems.validation([{ field: 'expiresOn', code: 'invalid', message: 'Use a real date such as 2027-03-31.' }]);
    await this.documents.assertClean(tx, body.documentId, 'contact', contactId, 'documentId');
    const document = await tx.selectFrom('documents').select(['documentTypeCode', 'expiresOn']).where('id', '=', body.documentId).executeTakeFirstOrThrow();
    if (document.documentTypeCode !== 'insurance') throw Problems.validation([{ field: 'documentId', code: 'not-insurance', message: 'Choose the insurance document.' }]);
    await tx.updateTable('documents').set({ expiresOn: body.expiresOn }).where('id', '=', body.documentId).execute();
    await this.audit.record(tx, ctx, {
      action: 'supplier.insurance_recorded',
      entityType: 'contact',
      entityId: contactId,
      changes: { expiresOn: { old: document.expiresOn ?? null, new: body.expiresOn } },
      metadata: { documentId: body.documentId },
    });
    const timezone = (await tx.selectFrom('companies').select('defaultTimezone').where('id', '=', ctx.companyId).executeTakeFirstOrThrow()).defaultTimezone;
    return (await insuranceOf(tx, [contactId], todayIn(timezone))).get(contactId)!;
  }

  // ----------------------------------------------------------------- quotes (MR-6)

  async quotes(tx: Tx, ctx: TenantContext, id: string): Promise<QuoteDto[]> {
    await view(tx, ctx, id);
    return quoteRows(tx, id);
  }

  async addQuote(tx: Tx, ctx: TenantContext, id: string, body: AddQuoteBody): Promise<QuoteDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.assign', access)) throw Problems.forbidden('Your role does not take quotes on this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select(['status']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    if (!QUOTABLE.includes(current.status)) throw Problems.businessRule('Quotes are taken before the work starts.');
    const errors: FieldError[] = [];
    if (!(await supplierRow(tx, body.supplierContactId))) errors.push({ field: 'supplierContactId', code: 'not-supplier', message: 'Choose a contact recorded as a supplier.' });
    await checkCurrency(tx, body.amount.currency, body.amount.amount, 'amount', errors);
    if (body.taxAmount !== undefined) await checkCurrency(tx, body.amount.currency, body.taxAmount, 'taxAmount', errors);
    if (body.validUntil !== undefined && !isRealDate(body.validUntil)) errors.push({ field: 'validUntil', code: 'invalid', message: 'Use a real date.' });
    if (errors.length > 0) throw Problems.validation(errors);
    if (body.documentId) await this.documents.assertClean(tx, body.documentId, 'maintenance_request', id, 'documentId');
    const inserted = await tx
      .insertInto('maintenanceQuotes')
      .values({
        companyId: ctx.companyId,
        requestId: id,
        supplierContactId: body.supplierContactId,
        currencyCode: body.amount.currency,
        amount: body.amount.amount,
        taxAmount: body.taxAmount ?? '0',
        validUntil: body.validUntil ?? null,
        documentId: body.documentId ?? null,
        notes: body.notes ? body.notes : null,
        status: 'submitted',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit.record(tx, ctx, { action: 'maintenance.quote_added', entityType: 'maintenance_request', entityId: id, metadata: { quoteId: inserted.id, supplierContactId: body.supplierContactId, amount: body.amount, taxAmount: body.taxAmount ?? '0' } });
    return quoteRows(tx, id);
  }

  async acceptQuote(tx: Tx, ctx: TenantContext, id: string, quoteId: string): Promise<QuoteDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.assign', access)) throw Problems.forbidden('Your role does not accept quotes on this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select(['status', 'approvalStatus']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    const quote = await tx.selectFrom('maintenanceQuotes').selectAll().where('id', '=', quoteId).where('requestId', '=', id).forUpdate().executeTakeFirst();
    if (!quote) throw Problems.notFound();
    if (!QUOTABLE.includes(current.status)) throw Problems.businessRule('A quote is accepted before the work starts; a new quote after a rejection starts a new approval round.');
    if (quote.status !== 'submitted') throw Problems.businessRule(`This quote is ${quote.status}.`);
    if (quote.validUntil !== null) {
      const timezone = (await tx.selectFrom('maintenanceRequests as r').innerJoin('properties as p', 'p.id', 'r.propertyId').select('p.timezone').where('r.id', '=', id).executeTakeFirstOrThrow()).timezone;
      const until = typeof quote.validUntil === 'string' ? quote.validUntil : (quote.validUntil as Date).toISOString().slice(0, 10);
      if (until < todayIn(timezone)) throw Problems.businessRule(`This quote was valid until ${until}; ask the supplier for a new one.`);
    }
    const accepted = await tx.selectFrom('maintenanceQuotes').select('id').where('requestId', '=', id).where('status', '=', 'accepted').executeTakeFirst();
    if (accepted) throw Problems.businessRule('Another quote is accepted; reject it first.');
    await tx.updateTable('maintenanceQuotes').set({ status: 'accepted' }).where('id', '=', quoteId).execute();
    // The accepted quote is the cost the landlord is asked about; a decision covers only the amount it was on (P8-D9).
    const total = (toScaled(String(quote.amount)) + toScaled(String(quote.taxAmount))).toString();
    await tx
      .updateTable('maintenanceRequests')
      .set({ currencyCode: quote.currencyCode, estimatedCost: sql<string>`${scaledToText(total)}::numeric` })
      .where('id', '=', id)
      .execute();
    await this.audit.record(tx, ctx, { action: 'maintenance.quote_accepted', entityType: 'maintenance_request', entityId: id, metadata: { quoteId, total: { amount: scaledToText(total), currency: quote.currencyCode }, previousApproval: current.approvalStatus } });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.quote_accepted', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, quoteId } });
    return quoteRows(tx, id);
  }

  async rejectQuote(tx: Tx, ctx: TenantContext, id: string, quoteId: string, body: RejectQuoteBody): Promise<QuoteDto[]> {
    const access = await view(tx, ctx, id);
    if (!canOnWorkOrder(ctx, 'maintenance.assign', access)) throw Problems.forbidden('Your role does not reject quotes on this work order.');
    const current = await tx.selectFrom('maintenanceRequests').select(['status', 'approvalStatus']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
    const quote = await tx.selectFrom('maintenanceQuotes').select(['status', 'notes']).where('id', '=', quoteId).where('requestId', '=', id).forUpdate().executeTakeFirst();
    if (!quote) throw Problems.notFound();
    if (!['submitted', 'accepted'].includes(quote.status)) throw Problems.businessRule(`This quote is ${quote.status}.`);
    if (quote.status === 'accepted' && current.status === 'awaiting_approval') throw Problems.businessRule('The landlord is deciding on this quote; record their decision first.');
    if (quote.status === 'accepted' && !QUOTABLE.includes(current.status)) throw Problems.businessRule('The work has started on this quote.');
    const notes = body.reason ? [quote.notes, `Rejected: ${body.reason}`].filter(Boolean).join('\n') : quote.notes;
    await tx.updateTable('maintenanceQuotes').set({ status: 'rejected', notes }).where('id', '=', quoteId).execute();
    if (quote.status === 'accepted') {
      // The cost came from this quote. A decision on it stays on record, on its own amount (P8-D9).
      await tx.updateTable('maintenanceRequests').set({ estimatedCost: null }).where('id', '=', id).execute();
    }
    await this.audit.record(tx, ctx, { action: 'maintenance.quote_rejected', entityType: 'maintenance_request', entityId: id, metadata: { quoteId, wasAccepted: quote.status === 'accepted', previousApproval: current.approvalStatus } });
    return quoteRows(tx, id);
  }

  // ----------------------------------------------------------------- landlord approval (MR-6, MR-7; P8-D9)

  async requestApproval(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: RequestApprovalBody): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.assign');
    if (current.status !== 'assigned') throw Problems.businessRule('Ask the landlord once the work order is assigned and before the work starts.');
    if (current.approvalStatus === 'pending') throw Problems.businessRule('The landlord has been asked already.');
    const accepted = await tx.selectFrom('maintenanceQuotes').select('id').where('requestId', '=', id).where('status', '=', 'accepted').executeTakeFirst();
    if (body.estimate) {
      if (accepted) throw Problems.validation([{ field: 'estimate', code: 'quote-accepted', message: 'The accepted quote is what the landlord approves.' }]);
      const errors: FieldError[] = [];
      await checkCurrency(tx, body.estimate.currency, body.estimate.amount, 'estimate', errors);
      if (errors.length > 0) throw Problems.validation(errors);
      await tx.updateTable('maintenanceRequests').set({ estimatedCost: body.estimate.amount, currencyCode: body.estimate.currency }).where('id', '=', id).execute();
    }
    const state = await approvalState(tx, id);
    if (!state.required) {
      const why: Record<string, string> = {
        'no-agreement': 'No management agreement covers this property: there is no landlord to ask, and the agency decides (P8-D9).',
        'within-limit': "The cost is within the agreement's approval limit; no approval is needed.",
        'no-cost-yet': 'Accept a quote, or give an estimate, so the landlord knows what they approve.',
      };
      throw Problems.businessRule(why[state.reason] ?? 'No approval is needed.');
    }
    if (state.amount === null) throw Problems.validation([{ field: 'estimate', code: 'required', message: 'Accept a quote, or give an estimate, so the landlord knows what they approve.' }]);
    if (state.cleared) throw Problems.businessRule('The landlord has approved this cost already.');
    // A new round (from no approval, or after a decision on another amount) asks about this amount.
    await tx
      .updateTable('maintenanceRequests')
      .set({ status: 'awaiting_approval', approvalStatus: 'pending', approvalAmount: state.amount.amount, approvalCurrencyCode: state.amount.currency })
      .where('id', '=', id)
      .execute();
    await this.audit.record(tx, ctx, {
      action: 'maintenance.approval_requested',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: { basis: state.basis, amount: state.amount, limit: state.limit, agreementId: state.agreement?.id ?? null, reason: state.reason, previousDecision: current.approvalStatus },
    });
    await this.audit.emit(tx, ctx, {
      eventType: 'maintenance.approval_requested',
      aggregateType: 'maintenance_request',
      aggregateId: id,
      payload: { requestId: id, landlordContactId: state.landlord?.id ?? null, amount: state.amount },
    });
  }

  /** A landlord's written decision, recorded by staff with its evidence (MR-7). */
  async recordDecision(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, body: RecordDecisionBody): Promise<void> {
    const { current } = await lock(tx, ctx, id, expectedVersion, 'maintenance.approve');
    if (current.status !== 'awaiting_approval' || current.approvalStatus !== 'pending') throw Problems.businessRule('This work order is not waiting for the landlord.');
    if (body.decision === 'rejected' && !body.reason) throw Problems.validation([{ field: 'reason', code: 'required', message: "Give the landlord's reason." }]);
    await this.documents.assertClean(tx, body.documentId, 'maintenance_request', id, 'documentId');
    const state = await approvalState(tx, id);
    if (!state.landlord) throw Problems.businessRule('No landlord can be named for this work order.');
    await tx
      .updateTable('maintenanceRequests')
      .set({
        approvalStatus: body.decision,
        approvedAt: sql<Date>`now()`,
        approvedByContactId: state.landlord.id,
        approvedByMembershipId: actingMembership(ctx),
        approvalReason: body.reason ?? null,
        approvalDocumentId: body.documentId,
        status: 'assigned',
      })
      .where('id', '=', id)
      .execute();
    // A rejected quote is no longer the accepted one; the next quote starts a new round.
    if (body.decision === 'rejected') await tx.updateTable('maintenanceQuotes').set({ status: 'rejected' }).where('requestId', '=', id).where('status', '=', 'accepted').execute();
    await this.audit.record(tx, ctx, {
      action: body.decision === 'approved' ? 'maintenance.approved' : 'maintenance.rejected',
      entityType: 'maintenance_request',
      entityId: id,
      metadata: { landlordContactId: state.landlord.id, documentId: body.documentId, recordedInWriting: true, amount: state.asked },
    });
    await this.audit.emit(tx, ctx, { eventType: 'maintenance.approval_recorded', aggregateType: 'maintenance_request', aggregateId: id, payload: { requestId: id, decision: body.decision } });
  }
}

// ----------------------------------------------------------------- shared rules

/** The approval rule of P8-D9 for a work order, from its management agreement and its cost. */
export async function approvalState(tx: Tx, id: string): Promise<ApprovalStateDto> {
  const request = await tx
    .selectFrom('maintenanceRequests as r')
    .innerJoin('properties as p', 'p.id', 'r.propertyId')
    .leftJoin('companyMemberships as am', 'am.id', 'r.approvedByMembershipId')
    .leftJoin('users as au', 'au.id', 'am.userId')
    .leftJoin('documents as ad', 'ad.id', 'r.approvalDocumentId')
    .select([
      'r.propertyId', 'r.unitId', 'r.approvalStatus', 'r.approvedAt', 'r.approvedByMembershipId', 'au.displayName as recorderName', 'r.approvalReason',
      'r.approvalDocumentId', 'ad.title as evidenceTitle', 'r.estimatedCost', 'r.currencyCode', 'r.approvalAmount', 'r.approvalCurrencyCode', 'p.timezone',
    ])
    .where('r.id', '=', id)
    .executeTakeFirstOrThrow();
  const today = todayIn(request.timezone);
  const agreement = await tx
    .selectFrom('managementAgreements as m')
    .innerJoin('contacts as c', 'c.id', 'm.landlordContactId')
    .select(['m.id', 'm.reference', 'm.expenseApprovalLimit', 'm.currencyCode', 'm.landlordContactId', 'c.displayName', 'm.unitId'])
    .where('m.propertyId', '=', request.propertyId)
    .where('m.status', '=', 'active')
    .where('m.startDate', '<=', today)
    .where((eb) => eb.or([eb('m.endDate', 'is', null), eb('m.endDate', '>=', today)]))
    .where((eb) => (request.unitId ? eb.or([eb('m.unitId', '=', request.unitId), eb('m.unitId', 'is', null)]) : eb('m.unitId', 'is', null)))
    .orderBy(sql`m.unit_id is null`)
    .executeTakeFirst();
  const quote = await tx.selectFrom('maintenanceQuotes').select(['amount', 'taxAmount', 'currencyCode']).where('requestId', '=', id).where('status', '=', 'accepted').executeTakeFirst();
  const codes = [quote?.currencyCode, request.currencyCode, agreement?.currencyCode, request.approvalCurrencyCode].filter((c): c is string => typeof c === 'string');
  const minor = codes.length > 0 ? await minorUnits(tx, codes) : new Map<string, number>();
  const money = (value: string, currency: string): MoneyDto => toMoney(value, currency, minor.get(currency) ?? 2);
  const basis: 'quote' | 'estimate' | null = quote ? 'quote' : request.estimatedCost !== null && request.currencyCode ? 'estimate' : null;
  const amountScaled = quote ? toScaled(String(quote.amount)) + toScaled(String(quote.taxAmount)) : request.estimatedCost !== null ? toScaled(String(request.estimatedCost)) : null;
  const currency = quote?.currencyCode ?? request.currencyCode;
  const amount = amountScaled !== null && currency ? money(scaledToText(amountScaled.toString()), currency) : null;
  const limit = agreement?.expenseApprovalLimit !== null && agreement?.expenseApprovalLimit !== undefined ? money(String(agreement.expenseApprovalLimit), agreement.currencyCode) : null;
  let required = false;
  let reason: ApprovalStateDto['reason'];
  if (!agreement) reason = 'no-agreement';
  else if (limit === null) {
    required = true;
    reason = 'no-limit';
  } else if (amountScaled === null || !currency) reason = 'no-cost-yet';
  else if (currency !== agreement.currencyCode) {
    required = true;
    reason = 'other-currency';
  } else if (amountScaled > toScaled(String(agreement.expenseApprovalLimit))) {
    required = true;
    reason = 'above-limit';
  } else reason = 'within-limit';
  const asked = request.approvalAmount !== null && request.approvalCurrencyCode ? money(String(request.approvalAmount), request.approvalCurrencyCode) : null;
  // An approval covers the amount it was on, and no more (a dearer quote or estimate needs a new round).
  const covered =
    request.approvalStatus === 'approved' &&
    asked !== null &&
    amountScaled !== null &&
    currency === request.approvalCurrencyCode &&
    amountScaled <= toScaled(String(request.approvalAmount));
  return {
    required,
    reason,
    basis,
    amount,
    limit,
    asked,
    cleared: request.approvalStatus !== 'pending' && (!required || covered),
    agreement: agreement ? { id: agreement.id, name: agreement.reference } : null,
    landlord: agreement ? { id: agreement.landlordContactId, name: agreement.displayName } : null,
    status: request.approvalStatus,
    decidedAt: request.approvedAt?.toISOString() ?? null,
    recordedBy: request.approvedByMembershipId ? { id: request.approvedByMembershipId, name: request.recorderName ?? '' } : null,
    decisionReason: request.approvalReason,
    evidence: request.approvalDocumentId ? { id: request.approvalDocumentId, name: request.evidenceTitle ?? '' } : null,
  };
}

export async function assignmentRows(tx: Tx, ids: readonly string[], onlyActive = false): Promise<WorkOrderAssignmentDto[]> {
  if (ids.length === 0) return [];
  let qb = tx
    .selectFrom('maintenanceAssignments as a')
    .leftJoin('companyMemberships as m', 'm.id', 'a.assigneeMembershipId')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .leftJoin('contacts as c', 'c.id', 'a.supplierContactId')
    .leftJoin('companyMemberships as bm', 'bm.id', 'a.assignedBy')
    .leftJoin('users as bu', 'bu.id', 'bm.userId')
    .leftJoin('companyMemberships as om', 'om.id', 'a.insuranceOverrideBy')
    .leftJoin('users as ou', 'ou.id', 'om.userId')
    .select([
      'a.id', 'a.assigneeMembershipId', 'u.displayName as memberName', 'a.supplierContactId', 'c.displayName as supplierName', 'a.status', 'a.scheduledStart', 'a.scheduledEnd',
      'a.assignedAt', 'a.assignedBy', 'bu.displayName as assignedByName', 'a.endedAt', 'a.insuranceOverrideReason', 'a.insuranceOverrideBy', 'ou.displayName as overrideByName',
    ])
    .where('a.requestId', 'in', [...ids]);
  if (onlyActive) qb = qb.where('a.status', '=', 'active');
  const rows = await qb.orderBy('a.assignedAt').orderBy('a.id').execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.assigneeMembershipId ? ('member' as const) : ('supplier' as const),
    assignee: row.assigneeMembershipId ? { id: row.assigneeMembershipId, name: row.memberName ?? '' } : { id: row.supplierContactId!, name: row.supplierName ?? '' },
    status: row.status,
    scheduledStart: row.scheduledStart?.toISOString() ?? null,
    scheduledEnd: row.scheduledEnd?.toISOString() ?? null,
    assignedAt: row.assignedAt.toISOString(),
    assignedBy: row.assignedBy ? { id: row.assignedBy, name: row.assignedByName ?? '' } : null,
    endedAt: row.endedAt?.toISOString() ?? null,
    insuranceOverride: row.insuranceOverrideReason && row.insuranceOverrideBy ? { reason: row.insuranceOverrideReason, by: { id: row.insuranceOverrideBy, name: row.overrideByName ?? '' } } : null,
  }));
}

async function quoteRows(tx: Tx, id: string): Promise<QuoteDto[]> {
  const rows = await tx
    .selectFrom('maintenanceQuotes as q')
    .innerJoin('contacts as c', 'c.id', 'q.supplierContactId')
    .leftJoin('documents as d', 'd.id', 'q.documentId')
    .select(['q.id', 'q.supplierContactId', 'c.displayName', 'q.currencyCode', 'q.amount', 'q.taxAmount', 'q.validUntil', 'q.documentId', 'd.title', 'q.status', 'q.notes', 'q.createdAt'])
    .where('q.requestId', '=', id)
    .orderBy('q.createdAt')
    .orderBy('q.id')
    .execute();
  const minor = rows.length > 0 ? await minorUnits(tx, [...new Set(rows.map((row) => row.currencyCode))]) : new Map<string, number>();
  return rows.map((row) => {
    const units = minor.get(row.currencyCode) ?? 2;
    const total = scaledToText((toScaled(String(row.amount)) + toScaled(String(row.taxAmount))).toString());
    return {
      id: row.id,
      supplier: { id: row.supplierContactId, name: row.displayName },
      amount: toMoney(String(row.amount), row.currencyCode, units),
      tax: toMoney(String(row.taxAmount), row.currencyCode, units),
      total: toMoney(total, row.currencyCode, units),
      validUntil: row.validUntil ? (typeof row.validUntil === 'string' ? row.validUntil : (row.validUntil as Date).toISOString().slice(0, 10)) : null,
      document: row.documentId ? { id: row.documentId, name: row.title ?? '' } : null,
      status: row.status,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/** Insurance on file per supplier: the latest expiry of a clean, current insurance document linked to the contact. */
export async function insuranceOf(tx: Tx, contactIds: readonly string[], today: string): Promise<Map<string, SupplierInsuranceDto>> {
  const out = new Map<string, SupplierInsuranceDto>();
  if (contactIds.length === 0) return out;
  const rows = await tx
    .selectFrom('documents as d')
    .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
    .innerJoin('documentLinks as k', 'k.documentId', 'd.id')
    .select(['k.entityId', sql<string>`max(d.expires_on)::text`.as('expiresOn')])
    .where('k.entityType', '=', 'contact')
    .where('k.entityId', 'in', [...contactIds])
    .where('d.documentTypeCode', '=', 'insurance')
    .where('d.archivedAt', 'is', null)
    .where('v.scanStatus', '=', 'clean')
    .where('d.expiresOn', 'is not', null)
    .groupBy('k.entityId')
    .execute();
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + EXPIRING_DAYS * 86_400_000).toISOString().slice(0, 10);
  for (const id of contactIds) {
    const expiresOn = rows.find((row) => row.entityId === id)?.expiresOn ?? null;
    const status = expiresOn === null ? 'missing' : expiresOn < today ? 'expired' : expiresOn <= soon ? 'expiring' : 'valid';
    out.set(id, { expiresOn, status });
  }
  return out;
}

export async function supplierRow(tx: Tx, contactId: string): Promise<{ id: string; name: string } | undefined> {
  const row = await tx
    .selectFrom('contacts as c')
    .select(['c.id', 'c.displayName as name'])
    .where('c.id', '=', contactId)
    .where('c.isAnonymised', '=', false)
    .where('c.archivedAt', 'is', null)
    .where('c.mergedIntoContactId', 'is', null)
    .where((eb) => eb.exists(eb.selectFrom('contactRelationships as r').select('r.id').whereRef('r.contactId', '=', 'c.id').where('r.relationshipType', '=', 'supplier').where('r.status', '=', 'active')))
    .executeTakeFirst();
  return row;
}

/** An active staff member whose role does maintenance work (maintenance.update) for the property's office. */
async function canDoMaintenance(tx: Tx, membershipId: string, officeId: string): Promise<boolean> {
  const row = await tx
    .selectFrom('companyMemberships as m')
    .innerJoin('rolePermissions as rp', 'rp.roleId', 'm.roleId')
    .select('rp.scope')
    .where('m.id', '=', membershipId)
    .where('m.status', '=', 'active')
    .where('m.membershipType', '=', 'staff')
    .where('rp.permissionKey', '=', 'maintenance.update')
    .executeTakeFirst();
  if (!row) return false;
  if (row.scope === 'all') return true;
  const office = await tx.selectFrom('membershipOffices').select('officeId').where('membershipId', '=', membershipId).where('officeId', '=', officeId).executeTakeFirst();
  return office !== undefined;
}

export async function checkCurrency(tx: Tx, currency: string, amount: string, field: string, errors: FieldError[]): Promise<void> {
  const known = await tx.selectFrom('currencies').select('minorUnits').where('code', '=', currency).executeTakeFirst();
  if (!known) errors.push({ field, code: 'currency', message: `"${currency}" is not a currency.` });
  else if (decimalPlaces(amount) > known.minorUnits) errors.push({ field, code: 'precision', message: `${currency} has ${known.minorUnits} decimal places.` });
}

function checkWindow(start: string | undefined, end: string | undefined, errors: FieldError[]): { start: Date; end: Date } | null {
  if (start === undefined && end === undefined) return null;
  if (start === undefined || end === undefined) {
    errors.push({ field: start === undefined ? 'scheduledStart' : 'scheduledEnd', code: 'required', message: 'Give the start and end of the visit.' });
    return null;
  }
  const window = { start: new Date(start), end: new Date(end) };
  if (window.end.getTime() <= window.start.getTime()) errors.push({ field: 'scheduledEnd', code: 'range', message: 'The visit ends after it starts.' });
  return window;
}

/** Staff who see maintenance, not technicians (SU-1). */
function staffOnly(ctx: TenantContext): void {
  const scope = ctx.permissions.get('maintenance.view')?.scope;
  if (scope === undefined || scope === 'assigned' || scope === 'linked') throw Problems.forbidden('Suppliers are managed by the office.');
}

/** The work order in the member's scope, else 404. */
export async function view(tx: Tx, ctx: TenantContext, id: string): Promise<WorkOrderAccessRow> {
  const access = await workOrderAccess(tx, id);
  if (!access || !canOnWorkOrder(ctx, 'maintenance.view', access)) throw Problems.notFound();
  return access;
}

/** The work order locked for a change needing `permission` in scope, at the expected version. */
export async function lock(tx: Tx, ctx: TenantContext, id: string, expectedVersion: number, permission: string) {
  const access = await view(tx, ctx, id);
  if (!canOnWorkOrder(ctx, permission, access)) throw Problems.forbidden('Your role does not allow this for this work order.');
  const current = await tx.selectFrom('maintenanceRequests').selectAll().where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
  if (current.version !== expectedVersion) throw Problems.preconditionFailed();
  return { current, access };
}

function isRealDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** A scaled integer (1/10,000ths) back to a decimal string. */
export function scaledToText(scaled: string): string {
  const negative = scaled.startsWith('-');
  const digits = (negative ? scaled.slice(1) : scaled).padStart(5, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}
