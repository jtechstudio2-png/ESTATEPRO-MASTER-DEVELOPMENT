import { Controller, Get, Injectable, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { sql } from 'kysely';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { MoneyDto, toSignedMoney } from '../common/money.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { contactWithinScope, scopeFor } from '../contacts/contact-access.js';
import { TenantDb, type Tx } from '../database/database.module.js';
import { leaseScopeSql } from './lettings-access.js';
import { minorUnits } from './receipts.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
/** The parties a rent balance is owed by: tenants and guarantors, not occupants or landlords. */
const LIABLE_ROLES = ['tenant', 'co_tenant', 'guarantor'];

export class ContactRentBalanceDto {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: MoneyDto, description: 'Charges posted and due today or earlier, with their adjustments, less allocated receipts: the running balance of the lease ledgers (RL-1). Negative is in credit' })
  balance!: MoneyDto;
  @ApiProperty({ description: 'Leases in this currency where the contact is a tenant, co-tenant or guarantor' }) leases!: number;
}

export class ContactRentBalancesDto {
  @ApiProperty() contactId!: string;
  @ApiProperty({ type: [ContactRentBalanceDto], description: 'One line per currency; amounts in different currencies are never added together (ADR-003)' })
  balances!: ContactRentBalanceDto[];
}

/**
 * X-C3 Rent panel on the contact record: what the contact owes across the
 * leases the member may see. "Today" is each property's business date, as in
 * the lease ledger; the sums are the ledger's, so the panel and the ledger
 * agree. Only leases within the member's rent.view scope are counted; a
 * contact outside the member's contact.view scope is not found.
 */
@Injectable()
export class ContactBalanceService {
  async balances(tx: Tx, ctx: TenantContext, contactId: string): Promise<ContactRentBalancesDto> {
    const contactScope = scopeFor(ctx, 'contact.view');
    const contact = await tx.selectFrom('contacts').select(['officeId', 'ownerMembershipId']).where('id', '=', contactId).executeTakeFirst();
    if (!contact || contactScope === null || !contactWithinScope(contactScope, ctx, contact)) throw Problems.notFound();

    const { rows } = await sql<{ currency: string; balance: string; leases: number }>`
      with liable as (
        select distinct l.id, l.currency_code, (now() at time zone p.timezone)::date as today
          from lease_parties lp
          join leases l on l.id = lp.lease_id
          join units u on u.id = l.unit_id
          join properties p on p.id = u.property_id
         where lp.contact_id = ${contactId}::uuid
           and lp.party_role = any(${LIABLE_ROLES}::text[])
           and ${leaseScopeSql(scopeFor(ctx, 'rent.view'), ctx)}
      )
      select x.currency_code as currency, count(*)::int as leases,
             sum(
               coalesce((select sum(c.total_amount) from rent_charges c
                          where c.lease_id = x.id and c.status = 'posted' and c.due_date <= x.today), 0)
             + coalesce((select sum(j.amount) from rent_charge_adjustments j join rent_charges c on c.id = j.rent_charge_id
                          where c.lease_id = x.id and j.adjusted_on <= x.today), 0)
             - coalesce((select sum(a.amount) from payment_allocations a join rent_charges c on c.id = a.rent_charge_id
                          where c.lease_id = x.id and a.allocated_on <= x.today), 0)
             )::text as balance
        from liable x
       group by x.currency_code
       order by x.currency_code`.execute(tx);

    const minors = await minorUnits(tx, rows.map((row) => row.currency));
    return {
      contactId,
      balances: rows.map((row) => ({ currency: row.currency, leases: row.leases, balance: toSignedMoney(row.balance, row.currency, minors.get(row.currency) ?? 2) })),
    };
  }
}

@ApiTags('Rent')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class ContactBalanceController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly service: ContactBalanceService,
  ) {}

  @Get('contacts/:contactId/rent-balance')
  @RequirePermission('rent.view')
  @ApiOperation({ summary: "The contact's rent balance per currency across the leases the member may see (X-C3)" })
  @ApiOkResponse({ type: ContactRentBalancesDto })
  async balances(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string): Promise<ContactRentBalancesDto> {
    return this.tenantDb.run(ctx, (tx) => this.service.balances(tx, ctx, contactId));
  }
}
