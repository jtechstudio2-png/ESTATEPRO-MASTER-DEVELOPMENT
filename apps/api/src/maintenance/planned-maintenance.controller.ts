import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { requireIfMatch, setVersionEtag } from '../common/http.js';
import { type FilterSpec, type ListQueryInput, parseListQuery, type SortSpec } from '../common/list-query.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { type PlannedSortField, PlannedMaintenanceService } from './planned-maintenance.service.js';
import { FREQUENCIES, type Frequency, MAX_INTERVAL } from './recurrence.js';
import { CreatePlannedMaintenanceBody, PlannedMaintenanceDto, PlannedMaintenancePageDto, RecurrencePreviewDto, UpdatePlannedMaintenanceBody } from './work-orders.dto.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const SORT = { allowed: { nextDueOn: 'timestamp', title: 'text' }, default: { field: 'nextDueOn', direction: 'asc' } } as const satisfies SortSpec<PlannedSortField>;
const CODE = /^[a-z][a-z0-9_]{0,49}$/;
const FILTERS: FilterSpec = {
  propertyId: { type: 'uuid', multi: true },
  unitId: { type: 'uuid', multi: true },
  categoryCode: { type: 'code', pattern: CODE, multi: true },
  active: { type: 'enum', values: ['true', 'false', 'all'] },
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Planned maintenance (Phase 8 M4; MNT-08; PM-1, PM-2). */
@ApiTags('Planned maintenance')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class PlannedMaintenanceController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly planned: PlannedMaintenanceService,
  ) {}

  @Get('planned-maintenance')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Schedules in your offices, next due first; inactive ones hidden unless asked for' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'Title' })
  @ApiQuery({ name: 'sort', required: false, enum: ['nextDueOn', '-nextDueOn', 'title', '-title'] })
  @ApiQuery({ name: 'filter[propertyId]', required: false })
  @ApiQuery({ name: 'filter[unitId]', required: false })
  @ApiQuery({ name: 'filter[categoryCode]', required: false })
  @ApiQuery({ name: 'filter[active]', required: false, enum: ['true', 'false', 'all'] })
  @ApiOkResponse({ type: PlannedMaintenancePageDto })
  async list(@Tenant() ctx: TenantContext, @Query() query: ListQueryInput): Promise<PlannedMaintenancePageDto> {
    const parsed = parseListQuery<PlannedSortField>(query, SORT, FILTERS);
    return this.tenantDb.run(ctx, (tx) => this.planned.list(tx, ctx, parsed));
  }

  @Get('planned-maintenance/preview')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'The next three due dates of a recurrence from today (PM-2), in the property\'s time zone when given' })
  @ApiQuery({ name: 'frequency', enum: FREQUENCIES })
  @ApiQuery({ name: 'interval' })
  @ApiQuery({ name: 'startsOn', description: 'yyyy-mm-dd' })
  @ApiQuery({ name: 'propertyId', required: false })
  @ApiOkResponse({ type: RecurrencePreviewDto })
  async preview(
    @Tenant() ctx: TenantContext,
    @Query('frequency') frequency: string,
    @Query('interval') interval: string,
    @Query('startsOn') startsOn: string,
    @Query('propertyId') propertyId?: string,
  ): Promise<RecurrencePreviewDto> {
    const n = Number(interval);
    const errors = [];
    if (!FREQUENCIES.includes(frequency as Frequency)) errors.push({ field: 'frequency', code: 'invalid', message: 'Weekly, monthly or yearly.' });
    else if (!Number.isInteger(n) || n < 1 || n > MAX_INTERVAL[frequency as Frequency]) errors.push({ field: 'interval', code: 'range', message: `Every 1 to ${MAX_INTERVAL[frequency as Frequency]}.` });
    if (!DATE.test(startsOn ?? '') || new Date(`${startsOn}T00:00:00Z`).toISOString().slice(0, 10) !== startsOn) errors.push({ field: 'startsOn', code: 'invalid', message: 'Use a real date such as 2027-03-31.' });
    if (propertyId !== undefined && !/^[0-9a-f-]{36}$/i.test(propertyId)) errors.push({ field: 'propertyId', code: 'invalid', message: 'Not a property.' });
    if (errors.length > 0) throw Problems.validation(errors);
    const timezone = propertyId
      ? await this.tenantDb.run(ctx, async (tx) => (await tx.selectFrom('properties').select('timezone').where('id', '=', propertyId).executeTakeFirst())?.timezone)
      : undefined;
    if (propertyId && !timezone) throw Problems.notFound();
    return { dates: this.planned.preview(ctx, frequency as Frequency, n, startsOn, timezone) };
  }

  @Get('planned-maintenance/:scheduleId')
  @RequirePermission('maintenance.view')
  @ApiOkResponse({ type: PlannedMaintenanceDto })
  async get(@Tenant() ctx: TenantContext, @Param('scheduleId', UUID_PARAM) id: string, @Res({ passthrough: true }) res: Response): Promise<PlannedMaintenanceDto> {
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.planned.get(tx, ctx, id)));
  }

  @Post('planned-maintenance')
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Plan recurring work: weekly, monthly or yearly every n from the first due date (P8-D12)' })
  @ApiCreatedResponse({ type: PlannedMaintenanceDto })
  async create(@Tenant() ctx: TenantContext, @Body() body: CreatePlannedMaintenanceBody, @Res({ passthrough: true }) res: Response): Promise<PlannedMaintenanceDto> {
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.planned.create(tx, ctx, body)));
  }

  @Patch('planned-maintenance/:scheduleId')
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Change a schedule; a new recurrence or first due date counts the next due date again from today' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: PlannedMaintenanceDto })
  async update(@Tenant() ctx: TenantContext, @Param('scheduleId', UUID_PARAM) id: string, @Body() body: UpdatePlannedMaintenanceBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<PlannedMaintenanceDto> {
    const version = requireIfMatch(ifMatch);
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.planned.update(tx, ctx, id, version, body)));
  }

  @Post('planned-maintenance/:scheduleId/deactivate')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Stop raising work orders (work orders already raised stay)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: PlannedMaintenanceDto })
  async deactivate(@Tenant() ctx: TenantContext, @Param('scheduleId', UUID_PARAM) id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<PlannedMaintenanceDto> {
    const version = requireIfMatch(ifMatch);
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.planned.setActive(tx, ctx, id, version, false)));
  }

  @Post('planned-maintenance/:scheduleId/activate')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Raise work orders again, from the next due date on or after today' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: PlannedMaintenanceDto })
  async activate(@Tenant() ctx: TenantContext, @Param('scheduleId', UUID_PARAM) id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<PlannedMaintenanceDto> {
    const version = requireIfMatch(ifMatch);
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.planned.setActive(tx, ctx, id, version, true)));
  }
}

function withEtag(res: Response, dto: PlannedMaintenanceDto): PlannedMaintenanceDto {
  setVersionEtag(res, dto.version);
  return dto;
}
