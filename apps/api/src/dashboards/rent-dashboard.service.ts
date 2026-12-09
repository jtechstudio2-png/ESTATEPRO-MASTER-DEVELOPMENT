import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { todayIn } from '../common/dates.js';
import { toMoney } from '../common/money.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { isRealDate } from '../lettings/agreements.service.js';
import { arrearsAsOf, nextActionsDue, totalsByCurrency } from '../lettings/arrears.service.js';
import { addDays } from '../lettings/charges.service.js';
import { leaseScopeSql } from '../lettings/lettings-access.js';
import { minorUnits, paymentScopeSql } from '../lettings/receipts.service.js';
import { unscaled } from '../lettings/rent-math.js';
import type { RentDashboardDto } from './dto.js';

export interface RentDashboardQuery {
  officeId: string | null;
  asOf: string | null;
}

/**
 * Rent dashboard (L7; Phase 3 design 06 §6; wireframe RD-1): what money is due
 * or late, and which leases need a decision? Every figure is counted in the
 * member's rent.view scope (the lease's office, through its property) and
 * equals the list its link opens. Money is per currency, never summed across
 * currencies. The as-of date (default today in the office's, else the
 * company's, time zone) reproduces the arrears as they stood at its end; the
 * other panels count today's records in windows that start on it.
 */
@Injectable()
export class RentDashboardService {
  async rent(tx: Tx, ctx: TenantContext, query: RentDashboardQuery): Promise<RentDashboardDto> {
    const scope = ctx.permissions.get('rent.view')?.scope;
    const office = query.officeId ? await this.office(tx, ctx, query.officeId, scope) : null;
    const timezone = office?.timezone ?? (await tx.selectFrom('companies').select('defaultTimezone').where('id', '=', ctx.companyId).executeTakeFirstOrThrow()).defaultTimezone;
    const today = todayIn(timezone);
    const asOf = query.asOf ?? today;
    if (!isRealDate(asOf)) throw Problems.validation([{ field: 'asOf', code: 'invalid', message: 'Use a real date such as 2026-11-30.' }]);
    // Arrears ahead of today would be a forecast, which they are not.
    if (asOf > today) throw Problems.validation([{ field: 'asOf', code: 'range', message: 'Choose today or an earlier date.' }]);

    const leaseScope = leaseScopeSql(scope, ctx);
    const officeFilter = office ? sql<boolean>`p.office_id = ${office.id}::uuid` : sql<boolean>`true`;
    const inScope = sql<boolean>`${leaseScope} and ${officeFilter}`;

    // Arrears ageing and the actions due on them (the arrears list's own query and filters).
    const arrears = await arrearsAsOf(tx, ctx, asOf, { officeIds: office ? [office.id] : null, leaseIds: null, currencies: null });
    const actionsDue = arrears.length === 0 ? new Set<string>() : await nextActionsDue(tx, arrears.map((row) => row.leaseId), asOf);
    const totals = totalsByCurrency(arrears);

    const dueTo = addDays(asOf, 6);
    const { rows: due } = await sql<{ currency: string; charges: number; amount: string }>`
      select c.currency_code as currency, count(*)::int as charges, sum(c.total_amount + c.adjusted_amount)::text as amount
        from rent_charges c
        join leases l on l.id = c.lease_id join units u on u.id = l.unit_id join properties p on p.id = u.property_id
       where c.company_id = ${ctx.companyId}::uuid and c.status = 'posted' and c.due_date between ${asOf}::date and ${dueTo}::date and ${inScope}
       group by c.currency_code order by c.currency_code`.execute(tx);

    const [to30, to60, to90] = [addDays(asOf, 30), addDays(asOf, 60), addDays(asOf, 90)];
    const { rows: [ending] } = await sql<{ within30: number; noDecision: number; within60: number; within90: number }>`
      select count(*) filter (where l.end_date <= ${to30}::date)::int as within30,
             count(*) filter (where l.end_date <= ${to30}::date and l.renewal_status in ('not_due', 'pending_decision'))::int as "noDecision",
             count(*) filter (where l.end_date > ${to30}::date and l.end_date <= ${to60}::date)::int as within60,
             count(*) filter (where l.end_date > ${to60}::date)::int as within90
        from leases l join units u on u.id = l.unit_id join properties p on p.id = u.property_id
       where l.company_id = ${ctx.companyId}::uuid and l.status in ('active', 'notice_given')
         and l.end_date between ${asOf}::date and ${to90}::date and ${inScope}`.execute(tx);

    const paymentFilter = sql<boolean>`${paymentScopeSql(scope, ctx)} and ${officeFilter}`;
    const chequesBy = addDays(asOf, 3);
    const { rows: [cheques] } = await sql<{ count: number }>`
      select count(*)::int as count
        from payments pay
        left join leases l on l.id = pay.lease_id left join units u on u.id = l.unit_id left join properties p on p.id = u.property_id
       where pay.company_id = ${ctx.companyId}::uuid and pay.status = 'pending' and pay.instrument_date <= ${chequesBy}::date and ${paymentFilter}`.execute(tx);
    const { rows: unallocated } = await sql<{ currency: string; receipts: number; amount: string }>`
      select pay.currency_code as currency, count(*)::int as receipts, sum(pay.amount - pay.allocated_amount)::text as amount
        from payments pay
        left join leases l on l.id = pay.lease_id left join units u on u.id = l.unit_id left join properties p on p.id = u.property_id
       where pay.company_id = ${ctx.companyId}::uuid and pay.status = 'cleared' and pay.allocated_amount < pay.amount and ${paymentFilter}
       group by pay.currency_code order by pay.currency_code`.execute(tx);

    const protectBy = addDays(asOf, 7);
    const { rows: [deposits] } = await sql<{ known: number; due: number }>`
      select count(*)::int as known, count(*) filter (where d.protection_deadline <= ${protectBy}::date)::int as due
        from deposits d
        join leases l on l.id = d.lease_id join units u on u.id = l.unit_id join properties p on p.id = u.property_id
       where d.company_id = ${ctx.companyId}::uuid and d.status in ('expected', 'held') and d.protection_deadline is not null and ${inScope}`.execute(tx);

    const reviewBy = addDays(asOf, 60);
    const { rows: [reviews] } = await sql<{ count: number }>`
      select count(*)::int as count
        from leases l join units u on u.id = l.unit_id join properties p on p.id = u.property_id
       where l.company_id = ${ctx.companyId}::uuid and ${inScope}
         and exists (select 1 from rent_reviews rr where rr.company_id = l.company_id and rr.lease_id = l.id
                        and rr.status in ('scheduled', 'proposed') and rr.review_date <= ${reviewBy}::date)`.execute(tx);

    const minor = await minorUnits(tx, [...totals.map((row) => row.currency), ...due.map((row) => row.currency), ...unallocated.map((row) => row.currency)]);
    const money = (value: string, currency: string) => toMoney(value, currency, minor.get(currency) ?? 2);
    return {
      asOf,
      timezone,
      office: office ? { id: office.id, name: office.name } : null,
      generatedAt: new Date().toISOString(),
      arrears: totals.map((total) => {
        const cell = (name: keyof typeof total.buckets) => ({ amount: money(unscaled(total.buckets[name].amount), total.currency), leases: total.buckets[name].leases });
        return {
          currency: total.currency,
          days1To30: cell('1-30'),
          days31To60: cell('31-60'),
          days61To90: cell('61-90'),
          daysOver90: cell('90+'),
          outstanding: money(unscaled(total.outstanding), total.currency),
          leases: total.leases,
        };
      }),
      dueNext7Days: { from: asOf, to: dueTo, currencies: due.map((row) => ({ currency: row.currency, charges: row.charges, amount: money(row.amount, row.currency) })) },
      leasesEnding: { from: asOf, to30, to60, to90, within30: ending!.within30, within30NoDecision: ending!.noDecision, within31To60: ending!.within60, within61To90: ending!.within90 },
      chequesToBank: { dueBy: chequesBy, count: cheques!.count },
      depositsToProtect: deposits!.known === 0 ? null : { dueBy: protectBy, count: deposits!.due },
      unallocatedReceipts: unallocated.map((row) => ({ currency: row.currency, receipts: row.receipts, amount: money(row.amount, row.currency) })),
      rentReviewsDue: { dueBy: reviewBy, count: reviews!.count },
      arrearsActionsDue: arrears.filter((row) => actionsDue.has(row.leaseId)).length,
    };
  }

  /** The office filter: one of the member's offices (any office with an "all" scope). */
  private async office(tx: Tx, ctx: TenantContext, officeId: string, scope: string | undefined): Promise<{ id: string; name: string; timezone: string }> {
    const office = await tx.selectFrom('offices').select(['id', 'name', 'timezone']).where('id', '=', officeId).executeTakeFirst();
    if (!office || (scope !== 'all' && !ctx.officeIds.includes(officeId))) {
      throw Problems.validation([{ field: 'officeId', code: 'out-of-scope', message: 'Choose one of your offices.' }]);
    }
    return office;
  }
}

