import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { toMoney, toSignedMoney } from '../common/money.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { minorUnits } from '../lettings/receipts.service.js';
import { landlordContact, landlordScope, RUNNING } from './portal-access.js';
import type { LandlordHomeDto, LandlordLeaseDto, LandlordPropertyDto, LandlordPropertySummaryDto, LandlordUnitDto, PortalMonthDto, PortalRentFigureDto } from './portal.dto.js';
import { sharedDocumentCount } from './tenant-portal.service.js';

/**
 * The landlord portal (PL-1, PL-2; LET-11; #9, #12; P7-D13). Properties the
 * contact owns or manages through an active agreement (until the day after
 * that ends, in the property time zone) and units of leases where they are the
 * landlord party. Rent figures exclude deposits (not the landlord's rent).
 * Tenants are named; their contact details, identity and payment instruments
 * are never returned. No statements until Finance (readiness R6, P7-D2).
 */
@Injectable()
export class LandlordPortalService {
  async home(tx: Tx, ctx: TenantContext): Promise<LandlordHomeDto> {
    const contactId = landlordContact(ctx);
    const scope = await landlordScope(tx, contactId);
    const propertyIds = [...new Set(scope.units.values())];
    if (propertyIds.length === 0) return { properties: [], sharedDocuments: await sharedDocumentCount(tx), statementsAvailable: false };
    const leaseIds = scope.leases.map((lease) => lease.leaseId);

    const [properties, running, figures] = await Promise.all([
      tx.selectFrom('properties').select(['id', 'name', 'reference']).where('id', 'in', propertyIds).orderBy('name').orderBy('id').execute(),
      leaseIds.length === 0
        ? Promise.resolve([])
        : tx.selectFrom('leases').select('unitId').where('id', 'in', leaseIds).where('status', 'in', [...RUNNING]).execute(),
      this.rentThisMonth(tx, leaseIds),
    ]);
    const minors = await minorUnits(tx, figures.map((figure) => figure.currency));
    const letUnits = new Set(running.map((lease) => lease.unitId));

    const summaries = properties.map((property): LandlordPropertySummaryDto => {
      const units = [...scope.units.entries()].filter(([, propertyId]) => propertyId === property.id).map(([unitId]) => unitId);
      const let_ = units.filter((unitId) => letUnits.has(unitId)).length;
      return {
        id: property.id,
        name: property.name ?? property.reference,
        units: units.length,
        let: let_,
        vacant: units.length - let_,
        rentThisMonth: figures
          .filter((figure) => figure.propertyId === property.id)
          .map((figure): PortalRentFigureDto => {
            const minor = minors.get(figure.currency) ?? 2;
            return {
              currency: figure.currency,
              due: toSignedMoney(figure.due, figure.currency, minor),
              received: toSignedMoney(figure.received, figure.currency, minor),
              arrears: toMoney(figure.arrears, figure.currency, minor),
            };
          }),
      };
    });
    return { properties: summaries, sharedDocuments: await sharedDocumentCount(tx), statementsAvailable: false };
  }

  async property(tx: Tx, ctx: TenantContext, propertyId: string): Promise<LandlordPropertyDto> {
    const contactId = landlordContact(ctx);
    const scope = await landlordScope(tx, contactId);
    const unitIds = [...scope.units.entries()].filter(([, candidate]) => candidate === propertyId).map(([unitId]) => unitId);
    if (unitIds.length === 0) throw Problems.notFound();
    const property = await tx.selectFrom('properties').select(['id', 'name', 'reference']).where('id', '=', propertyId).executeTakeFirst();
    if (!property) throw Problems.notFound();
    const leaseIds = scope.leases.filter((lease) => lease.propertyId === propertyId).map((lease) => lease.leaseId);

    const [units, leases, tenants, deposits, months, agreements] = await Promise.all([
      tx.selectFrom('units').select(['id', 'unitLabel']).where('id', 'in', unitIds).orderBy('unitLabel').orderBy('id').execute(),
      leaseIds.length === 0
        ? Promise.resolve([])
        : tx
            .selectFrom('leases')
            .select(['id', 'unitId', 'reference', 'status', 'startDate', 'endDate', 'rentAmount', 'currencyCode', 'rentFrequency'])
            .where('id', 'in', leaseIds)
            .where('status', 'in', [...RUNNING])
            .orderBy('startDate', 'desc')
            .execute(),
      leaseIds.length === 0
        ? Promise.resolve([])
        : tx
            .selectFrom('leaseParties as lp')
            .innerJoin('contacts as c', 'c.id', 'lp.contactId')
            .select(['lp.leaseId', 'c.displayName'])
            .where('lp.leaseId', 'in', leaseIds)
            .where('lp.partyRole', 'in', ['tenant', 'co_tenant'])
            .orderBy('lp.isPrimary', 'desc')
            .orderBy('c.displayName')
            .execute(),
      leaseIds.length === 0
        ? Promise.resolve([])
        : tx
            .selectFrom('deposits')
            .select(['leaseId', 'status', 'amount', 'currencyCode', 'receivedOn', 'protectedAt', 'schemeReference', 'returnedAmount'])
            .where('leaseId', 'in', leaseIds)
            .orderBy('createdAt', 'desc')
            .execute(),
      this.months(tx, leaseIds),
      tx
        .selectFrom('managementAgreements as m')
        .leftJoin('units as u', 'u.id', 'm.unitId')
        .select(['m.id', 'm.reference', 'm.serviceLevel', 'm.status', 'm.startDate', 'm.endDate', 'u.unitLabel'])
        .where('m.propertyId', '=', propertyId)
        .where('m.landlordContactId', '=', contactId)
        .where('m.status', 'in', ['active', 'suspended'])
        .orderBy('m.startDate')
        .execute(),
    ]);
    const minors = await minorUnits(tx, [...leases.map((lease) => lease.currencyCode), ...months.map((month) => month.currency)]);

    return {
      id: property.id,
      name: property.name ?? property.reference,
      units: units.map((unit): LandlordUnitDto => {
        const lease = leases.find((candidate) => candidate.unitId === unit.id);
        const minor = lease ? (minors.get(lease.currencyCode) ?? 2) : 2;
        const deposit = lease ? deposits.find((candidate) => candidate.leaseId === lease.id) : undefined;
        const current: LandlordLeaseDto | null = lease
          ? {
              id: lease.id,
              reference: lease.reference,
              status: lease.status,
              tenantNames: tenants.filter((tenant) => tenant.leaseId === lease.id).map((tenant) => tenant.displayName),
              startDate: lease.startDate,
              endDate: lease.endDate,
              rent: toMoney(lease.rentAmount, lease.currencyCode, minor),
              rentFrequency: lease.rentFrequency,
              deposit: deposit
                ? {
                    status: deposit.status,
                    amount: toMoney(deposit.amount, deposit.currencyCode, minor),
                    receivedOn: deposit.receivedOn,
                    protectedAt: deposit.protectedAt?.toISOString() ?? null,
                    schemeReference: deposit.schemeReference,
                    returnedAmount: deposit.returnedAmount === null ? null : toMoney(deposit.returnedAmount, deposit.currencyCode, minor),
                  }
                : null,
            }
          : null;
        return {
          id: unit.id,
          label: unit.unitLabel,
          currentLease: current,
          months: months
            .filter((month) => month.unitId === unit.id)
            .map((month): PortalMonthDto => {
              const monthMinor = minors.get(month.currency) ?? 2;
              return { month: month.month, due: toSignedMoney(month.due, month.currency, monthMinor), received: toSignedMoney(month.received, month.currency, monthMinor) };
            }),
        };
      }),
      agreements: agreements.map((agreement) => ({
        id: agreement.id,
        reference: agreement.reference,
        serviceLevel: agreement.serviceLevel,
        status: agreement.status,
        startDate: agreement.startDate,
        endDate: agreement.endDate,
        unitLabel: agreement.unitLabel,
      })),
    };
  }

  /** Per property and currency: due this month (property time zone), received against it, and arrears (outstanding on charges past due). */
  private async rentThisMonth(tx: Tx, leaseIds: string[]): Promise<Array<{ propertyId: string; currency: string; due: string; received: string; arrears: string }>> {
    if (leaseIds.length === 0) return [];
    const { rows } = await sql<{ propertyId: string; currency: string; due: string; received: string; arrears: string }>`
      with charge as (
        select u.property_id, c.currency_code, c.due_date, (now() at time zone p.timezone)::date as today,
               c.total_amount + coalesce((select sum(j.amount) from rent_charge_adjustments j where j.rent_charge_id = c.id), 0) as owed,
               coalesce((select sum(a.amount) from payment_allocations a where a.rent_charge_id = c.id), 0) as paid
          from rent_charges c
          join leases l on l.id = c.lease_id
          join units u on u.id = l.unit_id
          join properties p on p.id = u.property_id
         where c.lease_id = any(${leaseIds}::uuid[]) and c.status = 'posted' and c.charge_type <> 'deposit')
      select property_id as "propertyId", currency_code as currency,
             coalesce(sum(owed) filter (where date_trunc('month', due_date) = date_trunc('month', today)), 0)::text as due,
             coalesce(sum(paid) filter (where date_trunc('month', due_date) = date_trunc('month', today)), 0)::text as received,
             coalesce(sum(greatest(owed - paid, 0)) filter (where due_date < today), 0)::text as arrears
        from charge
       group by property_id, currency_code
       order by currency_code`.execute(tx);
    return rows;
  }

  /** Per unit, month and currency: due and received, this month and the 11 before (property time zone). */
  private async months(tx: Tx, leaseIds: string[]): Promise<Array<{ unitId: string; month: string; currency: string; due: string; received: string }>> {
    if (leaseIds.length === 0) return [];
    const { rows } = await sql<{ unitId: string; month: string; currency: string; due: string; received: string }>`
      select l.unit_id as "unitId", to_char(c.due_date, 'YYYY-MM') as month, c.currency_code as currency,
             sum(c.total_amount + coalesce((select sum(j.amount) from rent_charge_adjustments j where j.rent_charge_id = c.id), 0))::text as due,
             sum(coalesce((select sum(a.amount) from payment_allocations a where a.rent_charge_id = c.id), 0))::text as received
        from rent_charges c
        join leases l on l.id = c.lease_id
        join units u on u.id = l.unit_id
        join properties p on p.id = u.property_id
       where c.lease_id = any(${leaseIds}::uuid[]) and c.status = 'posted' and c.charge_type <> 'deposit'
         and c.due_date >= (date_trunc('month', (now() at time zone p.timezone)::date) - interval '11 months')::date
         and c.due_date < (date_trunc('month', (now() at time zone p.timezone)::date) + interval '1 month')::date
       group by l.unit_id, to_char(c.due_date, 'YYYY-MM'), c.currency_code
       order by 2 desc, 3`.execute(tx);
    return rows;
  }
}
