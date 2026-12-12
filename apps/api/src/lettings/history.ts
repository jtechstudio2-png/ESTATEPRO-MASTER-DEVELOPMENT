import { Controller, Get, Injectable, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { sql } from 'kysely';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { keysetEntryCondition, type ListQueryInput, type Page, type ParsedListQuery, parseListQuery, sortValueSql, toEntryPage } from '../common/list-query.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb, type Tx } from '../database/database.module.js';
import { HistoryEntryDto, HistoryPageDto } from '../listings/dto.js';
import { assertLettingsRecord } from './lettings-access.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const AUDIT_SORT = { allowed: { occurredAt: 'timestamp' }, default: { field: 'occurredAt', direction: 'desc' } } as const;

/**
 * The audit trail of a lease or a management agreement (MA-2, LS-3 "Activity"),
 * newest first, as the listing and property records show theirs. It is read
 * from the append-only audit log (ADR-008); the record's own visibility
 * decides who may read it (404 otherwise). Entries carry what the audit
 * recorded: actions, changed fields and ids, never bank or identity numbers.
 */
@Injectable()
export class LettingsHistoryService {
  async history(tx: Tx, ctx: TenantContext, entityType: 'lease' | 'management_agreement', id: string, query: ParsedListQuery<'occurredAt'>): Promise<Page<HistoryEntryDto>> {
    await assertLettingsRecord(tx, ctx, entityType, id, 'view');
    let qb = tx
      .selectFrom('auditLogs as a')
      .leftJoin('companyMemberships as m', 'm.id', 'a.actorMembershipId')
      .leftJoin('users as us', 'us.id', 'm.userId')
      .select(['a.id', 'a.occurredAt', 'a.action', 'a.actorMembershipId', 'us.displayName', 'a.changes', 'a.metadata'])
      .select(sortValueSql('a.occurredAt', 'timestamp').as('cursorValue'))
      .select(sql<string>`a.entry_no::text`.as('entryNoText'))
      .where('a.entityType', '=', entityType)
      .where('a.entityId', '=', id);
    if (query.cursor) qb = qb.where(keysetEntryCondition('a.occurredAt', 'a.entryNo', query.sort, query.cursor));
    const rows = await qb.orderBy('a.occurredAt', query.sort.direction).orderBy('a.entryNo', query.sort.direction).limit(query.limit + 1).execute();
    return toEntryPage(rows, query.limit, (r) => r.cursorValue, (r) => r.entryNoText, (r) => ({
      id: r.id,
      occurredAt: r.occurredAt.toISOString(),
      action: r.action,
      actorMembershipId: r.actorMembershipId,
      actorName: r.displayName,
      changes: (r.changes ?? null) as Record<string, unknown> | null,
      metadata: (r.metadata ?? {}) as Record<string, unknown>,
    }));
  }
}

function parseHistoryQuery(query: ListQueryInput) {
  return parseListQuery<'occurredAt'>(query, { allowed: { ...AUDIT_SORT.allowed }, default: { ...AUDIT_SORT.default } }, {}, 'entry');
}

@ApiTags('Leases')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class LettingsHistoryController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly service: LettingsHistoryService,
  ) {}

  @Get('leases/:leaseId/history')
  @RequirePermission('lease.view')
  @ApiOperation({ summary: "The lease's audit trail, newest first" })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiOkResponse({ type: HistoryPageDto })
  async leaseHistory(@Tenant() ctx: TenantContext, @Param('leaseId', UUID_PARAM) id: string, @Query() query: ListQueryInput): Promise<HistoryPageDto> {
    const parsed = parseHistoryQuery(query);
    return this.tenantDb.run(ctx, (tx) => this.service.history(tx, ctx, 'lease', id, parsed));
  }

  @Get('management-agreements/:agreementId/history')
  @ApiTags('Management agreements')
  @RequirePermission('management_agreement.view')
  @ApiOperation({ summary: "The agreement's audit trail, newest first" })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiOkResponse({ type: HistoryPageDto })
  async agreementHistory(@Tenant() ctx: TenantContext, @Param('agreementId', UUID_PARAM) id: string, @Query() query: ListQueryInput): Promise<HistoryPageDto> {
    const parsed = parseHistoryQuery(query);
    return this.tenantDb.run(ctx, (tx) => this.service.history(tx, ctx, 'management_agreement', id, parsed));
  }
}
