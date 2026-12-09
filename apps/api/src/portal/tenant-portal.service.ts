import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { toMoney, toSignedMoney } from '../common/money.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { paymentInstructions } from '../lettings/lettings-settings.service.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { scaled, unscaled } from '../lettings/rent-math.js';
import { type Capacity, portalContact, portalLeases, RUNNING } from './portal-access.js';
import type {
  PortalDepositDto,
  PortalInspectionDto,
  PortalLeaseCardDto,
  PortalLedgerDto,
  PortalLedgerEntryDto,
  PortalPartyDto,
  PortalReceiptDto,
  TenantHomeDto,
  TenantLeaseDto,
} from './portal.dto.js';

interface LeaseRow {
  id: string;
  reference: string;
  status: string;
  startDate: string;
  endDate: string | null;
  moveInDate: string | null;
  moveOutDate: string | null;
  noticeGivenOn: string | null;
  breakClauseDate: string | null;
  rentAmount: string;
  currencyCode: string;
  rentFrequency: string;
  noticePeriodDays: number | null;
  renewalStatus: string;
  unitLabel: string;
  propertyName: string;
  today: string;
  visibleUntil: string | null;
}

const TENANCY_CAPACITIES: readonly Capacity[] = ['tenant', 'guarantor'];
const RECENT_PAYMENTS = 5;

/**
 * The tenant portal (PT-1 to PT-4; LET-10; P7-D7, P7-D13). What a contact sees
 * is decided by the contact-keyed row-level security of migration 0040; these
 * reads add the capacity rules: guarantors see the balance, never payments.
 * Other parties are named, never their contact details; payers are not named.
 */
@Injectable()
export class TenantPortalService {
  constructor(private readonly audit: AuditService) {}

  async home(tx: Tx, ctx: TenantContext): Promise<TenantHomeDto> {
    const contactId = portalContact(ctx);
    const visible = (await portalLeases(tx, contactId)).filter((lease) => TENANCY_CAPACITIES.includes(lease.capacity));
    const capacities = new Map(visible.map((lease) => [lease.leaseId, lease.capacity]));
    const cards = await this.cards(tx, capacities);
    return { leases: cards, sharedDocuments: await sharedDocumentCount(tx) };
  }

  async lease(tx: Tx, ctx: TenantContext, leaseId: string): Promise<TenantLeaseDto> {
    const lease = await this.tenancy(tx, ctx, leaseId);
    const [card] = await this.cards(tx, new Map([[leaseId, lease.capacity]]));
    if (!card) throw Problems.notFound();
    const row = (await this.leaseRows(tx, [leaseId]))[0]!;
    const minor = await minorFor(tx, row.currencyCode);

    const parties = await tx
      .selectFrom('leaseParties as lp')
      .innerJoin('contacts as c', 'c.id', 'lp.contactId')
      .select(['c.displayName', 'lp.partyRole'])
      .where('lp.leaseId', '=', leaseId)
      .orderBy('lp.isPrimary', 'desc')
      .orderBy('c.displayName')
      .execute();
    const deposits = await tx
      .selectFrom('deposits')
      .select(['status', 'amount', 'currencyCode', 'receivedOn', 'protectedAt', 'schemeReference', 'returnedAmount'])
      .where('leaseId', '=', leaseId)
      .orderBy('createdAt')
      .execute();
    const inspections = await tx
      .selectFrom('inspections as i')
      .leftJoin('documents as d', 'd.id', 'i.reportDocumentId')
      .select(['i.id', 'i.reference', 'i.inspectionType', 'i.status', 'i.scheduledAt', 'i.completedAt', 'i.overallCondition', 'd.id as reportId'])
      .where('i.leaseId', '=', leaseId)
      .where('i.status', '<>', 'cancelled')
      .orderBy('i.scheduledAt')
      .orderBy('i.id')
      .execute();

    return {
      ...card,
      parties: parties.map((party): PortalPartyDto => ({ displayName: party.displayName, role: party.partyRole })),
      deposits: deposits.map((deposit): PortalDepositDto => ({
        status: deposit.status,
        amount: toMoney(deposit.amount, deposit.currencyCode, minor),
        receivedOn: deposit.receivedOn,
        protectedAt: deposit.protectedAt?.toISOString() ?? null,
        schemeReference: deposit.schemeReference,
        returnedAmount: deposit.returnedAmount === null ? null : toMoney(deposit.returnedAmount, deposit.currencyCode, minor),
      })),
      // A report is offered only once it has been shared (the row-level security hides it otherwise).
      inspections: inspections.map((inspection): PortalInspectionDto => ({
        id: inspection.id,
        reference: inspection.reference,
        inspectionType: inspection.inspectionType,
        status: inspection.status,
        scheduledAt: inspection.scheduledAt?.toISOString() ?? null,
        completedAt: inspection.completedAt?.toISOString() ?? null,
        overallCondition: inspection.overallCondition,
        reportDocumentId: inspection.reportId,
      })),
      moveInDate: row.moveInDate,
      moveOutDate: row.moveOutDate,
      noticeGivenOn: row.noticeGivenOn,
      breakClauseDate: row.breakClauseDate,
    };
  }

  /** PT-3: charges, payments (payers not named), reversals and adjustments (reasons stay internal), with the running balance. */
  async ledger(tx: Tx, ctx: TenantContext, leaseId: string): Promise<PortalLedgerDto> {
    const lease = await this.tenancy(tx, ctx, leaseId);
    if (lease.capacity === 'guarantor') throw Problems.forbidden('Payment details are visible to the tenant only.');
    const row = (await this.leaseRows(tx, [leaseId]))[0]!;
    const minor = await minorFor(tx, row.currencyCode);
    const money = (value: string) => toSignedMoney(value, row.currencyCode, minor);
    const { rows } = await sql<{ date: string; kind: 'charge' | 'payment' | 'reversal' | 'adjustment'; description: string; amount: string; chargeStatus: string | null; paymentId: string | null; chargeDescription: string | null; paymentReference: string | null; paymentStatus: string | null }>`
      select c.due_date::text as date, 'charge' as kind, c.description, c.total_amount::text as amount, c.status as "chargeStatus", null::uuid as "paymentId",
             null as "chargeDescription", null as "paymentReference", null as "paymentStatus",
             '1' || coalesce(c.period_start::text, '') || to_char(c.created_at, 'YYYYMMDDHH24MISSUS') || c.id::text as sort
        from rent_charges c
       where c.lease_id = ${leaseId}::uuid and c.status <> 'scheduled' and c.due_date <= ${row.today}::date
      union all
      select a.allocated_on::text, case when a.reversal_of_id is null then 'payment' else 'reversal' end,
             case when a.reversal_of_id is null then 'Payment · receipt ' || p.reference else 'Payment reversed · receipt ' || p.reference || ' (' || p.status || ')' end
               || ' · ' || rc.description,
             a.amount::text, null, p.id, rc.description, p.reference, p.status, '2' || to_char(a.created_at, 'YYYYMMDDHH24MISSUS') || a.id::text
        from payment_allocations a
        join rent_charges rc on rc.id = a.rent_charge_id
        join payments p on p.id = a.payment_id
       where rc.lease_id = ${leaseId}::uuid and a.allocated_on <= ${row.today}::date
      union all
      select j.adjusted_on::text, 'adjustment', 'Adjustment · ' || rc.description, j.amount::text, null, null, rc.description, null, null, '3' || lpad(j.entry_no::text, 20, '0')
        from rent_charge_adjustments j
        join rent_charges rc on rc.id = j.rent_charge_id
       where rc.lease_id = ${leaseId}::uuid and j.adjusted_on <= ${row.today}::date
       order by 1, 10`.execute(tx);

    let balance = 0n;
    const entries = rows.map((entry): PortalLedgerEntryDto => {
      const counted = entry.kind !== 'charge' || entry.chargeStatus === 'posted';
      const value = scaled(entry.amount);
      if (entry.kind === 'charge' && counted) balance += value;
      if (entry.kind === 'payment' || entry.kind === 'reversal') balance -= value;
      if (entry.kind === 'adjustment') balance += value;
      return {
        date: entry.date,
        kind: entry.kind,
        description: entry.description,
        charge: entry.kind === 'charge' ? money(entry.amount) : null,
        paid: entry.kind === 'payment' || entry.kind === 'reversal' ? money(entry.amount) : null,
        adjustment: entry.kind === 'adjustment' ? money(entry.amount) : null,
        balance: money(unscaled(balance)),
        counted,
        paymentId: entry.paymentId,
        chargeDescription: entry.chargeDescription,
        paymentReference: entry.paymentReference,
        paymentStatus: entry.paymentStatus,
      };
    });
    return { leaseId, reference: row.reference, currency: row.currencyCode, asOf: row.today, entries, balance: money(unscaled(balance)) };
  }

  /** PT-3 receipt: a payment on a lease where the contact is a tenant, or one they made. Guarantors are refused (PT-4). */
  async receipt(tx: Tx, ctx: TenantContext, paymentId: string): Promise<PortalReceiptDto> {
    const contactId = portalContact(ctx);
    const visible = await portalLeases(tx, contactId);
    if (visible.length > 0 && visible.every((lease) => lease.capacity === 'guarantor')) {
      throw Problems.forbidden('Payment details are visible to the tenant only.');
    }
    const payment = await tx
      .selectFrom('payments as p')
      .innerJoin('companies as co', 'co.id', 'p.companyId')
      .leftJoin('leases as l', 'l.id', 'p.leaseId')
      .leftJoin('units as u', 'u.id', 'l.unitId')
      .leftJoin('properties as pr', 'pr.id', 'u.propertyId')
      .leftJoin('contacts as c', 'c.id', 'p.payerContactId')
      .select([
        'p.id', 'p.reference', 'p.receivedOn', 'p.amount', 'p.allocatedAmount', 'p.currencyCode', 'p.methodCode', 'p.status', 'p.leaseId', 'p.payerContactId',
        'co.legalName', 'co.tradingName', 'l.reference as leaseReference', 'u.unitLabel', sql<string | null>`coalesce(pr.name, pr.reference)`.as('propertyName'), 'c.displayName as payerName',
      ])
      .where('p.id', '=', paymentId)
      .executeTakeFirst();
    const capacity = payment?.leaseId ? visible.find((lease) => lease.leaseId === payment.leaseId)?.capacity : undefined;
    if (!payment || (payment.payerContactId !== contactId && capacity !== 'tenant')) throw Problems.notFound();

    const minor = await minorFor(tx, payment.currencyCode);
    const allocations = await tx
      .selectFrom('paymentAllocations as a')
      .innerJoin('rentCharges as c', 'c.id', 'a.rentChargeId')
      .select(['c.description', 'c.dueDate', sql<string>`sum(a.amount)::text`.as('amount')])
      .where('a.paymentId', '=', paymentId)
      .groupBy(['c.id', 'c.description', 'c.dueDate'])
      .having(sql<boolean>`sum(a.amount) <> 0`)
      .orderBy('c.dueDate')
      .execute();
    await this.audit.record(tx, ctx, { action: 'portal.receipt_viewed', entityType: 'payment', entityId: paymentId });
    return {
      id: payment.id,
      reference: payment.reference,
      companyName: payment.tradingName ?? payment.legalName,
      receivedOn: payment.receivedOn,
      amount: toMoney(payment.amount, payment.currencyCode, minor),
      method: payment.methodCode,
      status: payment.status,
      leaseReference: payment.leaseReference,
      propertyName: payment.propertyName,
      unitLabel: payment.unitLabel,
      payerName: payment.payerContactId === contactId ? payment.payerName : null,
      allocations: allocations.map((line) => ({ description: line.description, dueDate: line.dueDate, amount: toMoney(line.amount, payment.currencyCode, minor) })),
      unallocated: toSignedMoney(unscaled(scaled(payment.amount) - scaled(payment.allocatedAmount)), payment.currencyCode, minor),
    };
  }

  /** A lease the contact sees as tenant or guarantor; anything else is not found. */
  private async tenancy(tx: Tx, ctx: TenantContext, leaseId: string): Promise<{ capacity: Capacity }> {
    const contactId = portalContact(ctx);
    const lease = (await portalLeases(tx, contactId)).find((candidate) => candidate.leaseId === leaseId);
    if (!lease || !TENANCY_CAPACITIES.includes(lease.capacity)) throw Problems.notFound();
    return { capacity: lease.capacity };
  }

  private async leaseRows(tx: Tx, leaseIds: string[]): Promise<LeaseRow[]> {
    if (leaseIds.length === 0) return [];
    const { rows } = await sql<LeaseRow>`
      select l.id, l.reference, l.status, l.start_date::text as "startDate", l.end_date::text as "endDate", l.move_in_date::text as "moveInDate",
             l.move_out_date::text as "moveOutDate", l.notice_given_on::text as "noticeGivenOn", l.break_clause_date::text as "breakClauseDate",
             l.rent_amount::text as "rentAmount", l.currency_code as "currencyCode", l.rent_frequency as "rentFrequency",
             l.notice_period_days as "noticePeriodDays", l.renewal_status as "renewalStatus", u.unit_label as "unitLabel", coalesce(p.name, p.reference) as "propertyName",
             (now() at time zone p.timezone)::date::text as today,
             case when l.status in ('ended', 'closed') then (l.end_date + interval '12 months')::date::text end as "visibleUntil"
        from leases l
        join units u on u.id = l.unit_id
        join properties p on p.id = u.property_id
       where l.id = any(${leaseIds}::uuid[])
       order by l.status in ('ended', 'closed'), l.start_date desc, l.id`.execute(tx);
    return rows;
  }

  private async cards(tx: Tx, capacities: Map<string, Capacity>): Promise<PortalLeaseCardDto[]> {
    const ids = [...capacities.keys()];
    const rows = await this.leaseRows(tx, ids);
    if (rows.length === 0) return [];
    const minors = await minorUnits(tx, rows.map((row) => row.currencyCode));
    const [tenants, charges, instructions] = await Promise.all([
      tx
        .selectFrom('leaseParties as lp')
        .innerJoin('contacts as c', 'c.id', 'lp.contactId')
        .select(['lp.leaseId', 'c.displayName'])
        .where('lp.leaseId', 'in', ids)
        .where('lp.partyRole', 'in', ['tenant', 'co_tenant'])
        .orderBy('lp.isPrimary', 'desc')
        .orderBy('c.displayName')
        .execute(),
      // Outstanding per posted charge (the same sum as the staff ledger); scheduled charges only name the next due.
      sql<{ leaseId: string; dueDate: string; outstanding: string; posted: boolean }>`
        select c.lease_id as "leaseId", c.due_date::text as "dueDate", c.status = 'posted' as posted,
               (c.total_amount
                 + coalesce((select sum(j.amount) from rent_charge_adjustments j where j.rent_charge_id = c.id), 0)
                 - coalesce((select sum(a.amount) from payment_allocations a where a.rent_charge_id = c.id), 0))::text as outstanding
          from rent_charges c
         where c.lease_id = any(${ids}::uuid[]) and c.status in ('posted', 'scheduled')
         order by c.due_date, c.id`.execute(tx),
      paymentInstructions(tx),
    ]);

    const cards: PortalLeaseCardDto[] = [];
    for (const row of rows) {
      const capacity = capacities.get(row.id)!;
      const minor = minors.get(row.currencyCode) ?? 2;
      const readOnly = !(RUNNING as readonly string[]).includes(row.status);
      let balance = 0n;
      let nextDue: { date: string; amount: bigint } | null = null;
      for (const charge of charges.rows.filter((candidate) => candidate.leaseId === row.id)) {
        const outstanding = scaled(charge.outstanding);
        if (charge.dueDate <= row.today) {
          if (charge.posted) balance += outstanding;
        } else if (nextDue === null && outstanding > 0n) nextDue = { date: charge.dueDate, amount: outstanding };
      }
      const isTenant = capacity === 'tenant';
      const payments = isTenant
        ? await tx
            .selectFrom('payments')
            .select(['id', 'reference', 'receivedOn', 'amount', 'currencyCode', 'status'])
            .where('leaseId', '=', row.id)
            .orderBy('receivedOn', 'desc')
            .orderBy('createdAt', 'desc')
            .limit(RECENT_PAYMENTS)
            .execute()
        : [];
      cards.push({
        id: row.id,
        reference: row.reference,
        capacity,
        status: row.status,
        readOnly,
        visibleUntil: row.visibleUntil,
        unitLabel: row.unitLabel,
        propertyName: row.propertyName,
        startDate: row.startDate,
        endDate: row.endDate,
        rent: toMoney(row.rentAmount, row.currencyCode, minor),
        rentFrequency: row.rentFrequency,
        noticePeriodDays: row.noticePeriodDays,
        renewalStatus: row.renewalStatus,
        tenantNames: tenants.filter((tenant) => tenant.leaseId === row.id).map((tenant) => tenant.displayName),
        balance: toSignedMoney(unscaled(balance), row.currencyCode, minor),
        nextDue: isTenant && nextDue ? { date: nextDue.date, amount: toMoney(unscaled(nextDue.amount), row.currencyCode, minor) } : null,
        paymentInstructions:
          isTenant && !readOnly
            ? instructions
                .filter((instruction) => instruction.currency === row.currencyCode)
                .map((instruction) => ({ bankAccountName: instruction.bankAccountName, text: instruction.text, reference: row.reference }))
            : [],
        recentPayments: payments.map((payment) => ({
          id: payment.id,
          reference: payment.reference,
          receivedOn: payment.receivedOn,
          amount: toMoney(payment.amount, payment.currencyCode, minor),
          status: payment.status,
        })),
      });
    }
    return cards;
  }
}

/** Documents shared with the viewer whose current version is clean (PD-1). */
export async function sharedDocumentCount(tx: Tx): Promise<number> {
  const row = await tx
    .selectFrom('documents as d')
    .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
    .select(sql<string>`count(*)`.as('count'))
    .where('d.archivedAt', 'is', null)
    .where('v.scanStatus', '=', 'clean')
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

async function minorFor(tx: Tx, currency: string): Promise<number> {
  return (await minorUnits(tx, [currency])).get(currency) ?? 2;
}
