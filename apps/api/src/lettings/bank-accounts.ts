import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { RequirePermission, Tenant } from '../auth/decorators.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { RefLabelDto } from '../contacts/dto.js';
import { scopeFor } from '../contacts/contact-access.js';
import { TenantDb, type Tx } from '../database/database.module.js';
import { csvDocument, type CsvValue } from '../exports/csv.js';
import { ExportJobDto } from '../exports/dto.js';
import { ExportsService } from '../exports/exports.service.js';
import { ChargesService } from './charges.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const PURPOSES = ['client_money', 'deposit_holding', 'operating'] as const;

export class BankAccountSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: PURPOSES }) purpose!: string;
  @ApiProperty({ enum: ['bank', 'mobile_money', 'cash', 'payment_provider'] }) accountType!: string;
  @ApiProperty({ type: String, nullable: true }) providerName!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty() countryCode!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Last four characters only; the account number never leaves the server (ADR-007)' }) last4!: string | null;
  @ApiProperty({ type: RefLabelDto, nullable: true }) office!: RefLabelDto | null;
}

export class BankAccountListDto {
  @ApiProperty({ type: [BankAccountSummaryDto] }) data!: BankAccountSummaryDto[];
}

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);

export class LedgerExportBody {
  @ApiProperty({ minLength: 5, maxLength: 300, example: 'Statement for the landlord meeting' })
  @Transform(trim) @IsString() @MinLength(5) @MaxLength(300)
  purpose!: string;
  @ApiPropertyOptional({ description: 'Ledger as of this date (default: today in the property time zone)' })
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf?: string;
}

const LEDGER_COLUMNS = ['date', 'entry', 'description', 'receipt', 'receipt_status', 'charge', 'paid', 'adjustment', 'balance', 'currency', 'counted'];

/**
 * Bank accounts for choosing where money arrived (RP-2, RP-3, DP-1, ST-2):
 * names, purpose, currency and the last four characters only. Managing the
 * accounts themselves belongs to Finance (Phase 9). Office-scoped members see
 * company-wide accounts and those of their offices.
 */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly charges: ChargesService,
    private readonly exports: ExportsService,
    private readonly audit: AuditService,
  ) {}

  async list(tx: Tx, ctx: TenantContext, purpose: string | undefined): Promise<BankAccountListDto> {
    if (purpose !== undefined && !(PURPOSES as readonly string[]).includes(purpose)) {
      throw Problems.validation([{ field: 'filter[purpose]', code: 'invalid', message: `Use one of: ${PURPOSES.join(', ')}.` }]);
    }
    const scope = scopeFor(ctx, 'rent.view');
    const { rows } = await sql<{ id: string; name: string; purpose: string; accountType: string; providerName: string | null; currency: string; countryCode: string; last4: string | null; officeId: string | null; officeName: string | null }>`
      select b.id, b.name, b.account_purpose as purpose, b.account_type as "accountType", b.provider_name as "providerName", b.currency_code as currency,
             b.country_code as "countryCode", b.last4, b.office_id as "officeId", o.name as "officeName"
        from bank_accounts b
        left join offices o on o.id = b.office_id
       where b.is_active
         ${purpose ? sql`and b.account_purpose = ${purpose}` : sql``}
         ${scope === 'all' ? sql`` : sql`and (b.office_id is null or b.office_id = any(${ctx.officeIds}::uuid[]))`}
       order by b.name, b.id`.execute(tx);
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        purpose: row.purpose,
        accountType: row.accountType,
        providerName: row.providerName,
        currency: row.currency,
        countryCode: row.countryCode,
        last4: row.last4,
        office: row.officeId ? { id: row.officeId, name: row.officeName ?? '' } : null,
      })),
    };
  }

  /**
   * RL-1 "CSV": one lease's ledger through the export pipeline (L2-D11) —
   * purpose stated, audited, expiring, downloadable only by the requester.
   * Payer names are left out; adjustment reasons are included for staff.
   */
  async exportLedger(tx: Tx, ctx: TenantContext, leaseId: string, body: LedgerExportBody): Promise<ExportJobDto> {
    const ledger = await this.charges.ledger(tx, ctx, leaseId, body.asOf);
    const csv = csvDocument(
      LEDGER_COLUMNS,
      ledger.entries.map((entry): CsvValue[] => [
        entry.date,
        entry.kind,
        entry.kind === 'charge' ? entry.description : entry.kind === 'adjustment' ? `${entry.chargeDescription ?? ''} · ${entry.reason ?? ''}` : entry.chargeDescription,
        entry.paymentReference,
        entry.paymentStatus,
        entry.charge?.amount ?? null,
        entry.paid?.amount ?? null,
        entry.adjustment?.amount ?? null,
        entry.balance.amount,
        ledger.currency,
        entry.counted,
      ]),
    );
    const parameters = { purpose: body.purpose, leaseId, lease: ledger.lease.name, asOf: ledger.asOf };
    const job = await this.exports.storeFile(tx, ctx, { exportType: 'lease_ledger', format: 'csv', contentType: 'text/csv; charset=utf-8', body: csv, rowCount: ledger.entries.length, parameters });
    await this.audit.record(tx, ctx, { action: 'lease.ledger_exported', entityType: 'lease', entityId: leaseId, metadata: { exportId: job.id, rows: ledger.entries.length, asOf: ledger.asOf, purpose: body.purpose } });
    return job;
  }
}

@ApiTags('Rent')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class BankAccountsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly accounts: BankAccountsService,
  ) {}

  @Get('bank-accounts')
  @RequirePermission('rent.view')
  @ApiOperation({ summary: 'Active bank accounts to choose from (name, purpose, currency, last four characters); managed in Finance' })
  @ApiQuery({ name: 'filter[purpose]', required: false, enum: PURPOSES })
  @ApiOkResponse({ type: BankAccountListDto })
  async list(@Tenant() ctx: TenantContext, @Query('filter') filter: Record<string, unknown> | undefined): Promise<BankAccountListDto> {
    const purpose = filter?.['purpose'];
    if (purpose !== undefined && typeof purpose !== 'string') throw Problems.validation([{ field: 'filter[purpose]', code: 'invalid', message: 'Give one purpose.' }]);
    return this.tenantDb.run(ctx, (tx) => this.accounts.list(tx, ctx, purpose));
  }

  @Post('leases/:leaseId/ledger/exports')
  @RequirePermission('lease.export')
  @ApiTags('Leases', 'Exports')
  @ApiOperation({ summary: 'Export the lease ledger as CSV (needs lease.export and rent.view on the lease; purpose stated, audited, expires)' })
  @ApiCreatedResponse({ type: ExportJobDto })
  async exportLedger(@Tenant() ctx: TenantContext, @Param('leaseId', UUID_PARAM) leaseId: string, @Body() body: LedgerExportBody, @Res({ passthrough: true }) res: Response): Promise<ExportJobDto> {
    const job = await this.tenantDb.run(ctx, (tx) => this.accounts.exportLedger(tx, ctx, leaseId, body));
    res.location(`/api/v1/exports/${job.id}`);
    return job;
  }
}
